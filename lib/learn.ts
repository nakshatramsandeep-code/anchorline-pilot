// Learning loops. Everything here is bounded and advisory-to-the-limits: it can nudge ranking, sizing and technical settings,
// but the hard rules (10% cap, 3-day hold, news reason, paper only) are enforced elsewhere and are never touched.
import { q, log, claim } from "./db";
import * as A from "./alpaca";
import { getConfig, saveConfig, Config } from "./config";
import type { TA } from "./ta";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const avg = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

// ---------- 1. describe every trade by a handful of buckets (the "features") ----------
export function eventClass(raw: string): string {
  const t = raw.toLowerCase();
  const rules: [RegExp, string][] = [
    [/acqui|merger|takeover|buyout|to be acquired|buy(s|ing)? .* for \$/, "M&A"],
    [/repurchase|buyback|dividend/, "buyback / dividend"],
    [/\bfda\b|approval|approves|clearance|phase [123]|trial|regulator/, "regulatory / clinical"],
    [/upgrade|downgrade|price target|initiat|overweight|outperform|rating/, "analyst action"],
    [/guidance|outlook|forecast|raises|lowers/, "guidance"],
    [/earnings|results|quarter|revenue|\beps\b|profit/, "earnings"],
    [/contract|award|partnership|agreement|supply|order|wins?\b/, "contract / partnership"],
    [/\bceo\b|\bcfo\b|chief|resign|appoint|director|departure/, "leadership"],
    [/launch|unveil|introduc|rollout|release|approval for/, "product"],
    [/lawsuit|settle|investigation|probe|recall/, "legal"],
    [/8-k|filing|form 8/, "filing"],
  ];
  for (const [re, name] of rules) if (re.test(t)) return name;
  return "other";
}

export type Features = Record<string, string>;
export function featuresOf(p: { eventType: string; headline: string; sector: string; ta: TA | null; price: number; dayMovePct: number | null; newsAgeMin: number; confidence: number; etMin: number }): Features {
  const f: Features = { event: eventClass(`${p.eventType} ${p.headline}`), sector: p.sector };
  if (p.ta) {
    f.volatility = p.ta.atrPct < 1.5 ? "low (<1.5%)" : p.ta.atrPct < 3 ? "medium (1.5-3%)" : "high (3%+)";
    if (p.ta.rsi != null) f.momentum = p.ta.rsi < 40 ? "weak (RSI<40)" : p.ta.rsi < 60 ? "neutral (40-60)" : p.ta.rsi < 70 ? "strong (60-70)" : "hot (70+)";
    const ref = p.ta.sma50 ?? p.ta.sma20;
    if (ref) { const d = (p.price / ref - 1) * 100; f.trend = d < 0 ? "below average" : d < 5 ? "just above average" : "well above average"; }
  }
  f.news_age = p.newsAgeMin < 60 ? "under 1h" : p.newsAgeMin < 360 ? "1-6h" : "over 6h";
  if (p.dayMovePct != null) f.day_move = p.dayMovePct < 0 ? "down today" : p.dayMovePct < 2 ? "0-2% up" : "2%+ up";
  f.confidence = p.confidence < 0.7 ? "60-70%" : p.confidence < 0.8 ? "70-80%" : "80%+";
  f.time_of_day = p.etMin < 10 * 60 + 30 ? "first hour" : p.etMin < 14 * 60 ? "midday" : "afternoon";
  return f;
}

// ---------- 2. live learning: every open or closed trade feeds the buckets it belongs to ----------
type Stat = { alpha: number; beta: number; n: number };
export async function loadStats(): Promise<Map<string, Stat>> {
  const r = await q<any>("SELECT dim, bucket, alpha, beta, n FROM learn_stats");
  return new Map(r.map((x) => [`${x.dim}:${x.bucket}`, { alpha: Number(x.alpha), beta: Number(x.beta), n: Number(x.n) }]));
}

// d = change in the trade's evidence score since last time (or the score itself the first time).
export async function applyEvidence(features: Features | null | undefined, s: number, prev: number | null) {
  if (!features) return;
  const first = prev == null;
  const dA = first ? s : s - (prev as number), dB = first ? 1 - s : -(s - (prev as number));
  for (const [dim, bucket] of Object.entries(features)) {
    await q(
      `INSERT INTO learn_stats(dim, bucket, alpha, beta, n) VALUES ($1::text, $2::text, 2 + $3::float8, 2 + $4::float8, $5::int)
       ON CONFLICT (dim, bucket) DO UPDATE SET alpha = learn_stats.alpha + $3::float8, beta = learn_stats.beta + $4::float8, n = learn_stats.n + $5::int, updated_at = now()`,
      [dim, bucket, dA, dB, first ? 1 : 0],
    );
  }
}

// What the history says about a new candidate. Bounded: sizing moves by at most +/-25%, and a candidate is only blocked when
// at least two of its buckets have lost clearly (5+ trades each, under 30% evidence score).
export function adjustFor(features: Features, stats: Map<string, Stat>): { mult: number; notes: string[]; block: string | null } {
  const parts: { key: string; p: number; n: number }[] = [];
  for (const [dim, bucket] of Object.entries(features)) {
    const st = stats.get(`${dim}:${bucket}`);
    if (!st || st.n < 2) continue;
    parts.push({ key: `${dim} = ${bucket}`, p: st.alpha / (st.alpha + st.beta), n: st.n });
  }
  const mult = parts.length ? 1 + clamp((avg(parts.map((x) => x.p)) - 0.5) * 1.2, -0.25, 0.25) : 1;
  const bad = parts.filter((x) => x.n >= 5 && x.p < 0.3);
  return {
    mult: +mult.toFixed(3),
    notes: parts.map((x) => `${x.key}: ${(x.p * 100).toFixed(0)}% over ${x.n} trades`),
    block: bad.length >= 2 ? `learned from our own trades: ${bad.map((x) => `${x.key} (${(x.p * 100).toFixed(0)}% over ${x.n})`).join(" and ")} have been losing` : null,
  };
}

// ---------- 3. shadow tracking: what would the trades we turned down have done? ----------
export function reasonClass(reason: string): string {
  const r = reason.toLowerCase();
  const rules: [RegExp, string][] = [
    [/reliable-sources/, "unreliable source"], [/learned/, "learned block"], [/downtrend/, "downtrend"], [/too volatile/, "too volatile"], [/overbought/, "overbought"], [/stretched/, "stretched"],
    [/already up|priced in/, "already up (priced in)"], [/down .*today/, "falling today"], [/spread/, "wide spread"], [/confidence/, "low confidence"],
    [/materiality/, "low materiality"], [/trust/, "distrusted source"], [/link did not open/, "dead link"],
  ];
  for (const [re, name] of rules) if (re.test(r)) return name;
  return "other";
}

export async function recordShadow(p: { signalId: number; ticker: string; reason: string; price0: number | null | undefined; features?: Features }) {
  if (!p.price0 || !(p.price0 > 0)) return;
  if ((["dead link", "wide spread", "other"] as string[]).includes(reasonClass(p.reason))) return;   // only filters worth checking against what happened next
  await q("INSERT INTO shadow(signal_id, ticker, cls, reason, price0, features) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (signal_id) DO NOTHING",
    [p.signalId, p.ticker, reasonClass(p.reason), p.reason.slice(0, 300), p.price0, p.features ? JSON.stringify(p.features) : null]);
}

export async function resolveShadows() {
  const rows = await q<any>("SELECT id, ticker, price0, ts, ret_4h FROM shadow WHERE NOT done AND ts < now() - interval '4 hours' ORDER BY id LIMIT 80");
  if (!rows.length) return { checked: 0 };
  const snaps = await A.getSnapshots([...new Set(rows.map((r) => r.ticker))] as string[]);
  let done = 0;
  for (const r of rows) {
    const px = snaps[r.ticker]?.latestTrade?.p;
    if (!px) continue;
    const ret = (px / Number(r.price0) - 1) * 100;
    const ageH = (Date.now() - new Date(r.ts).getTime()) / 3600e3;
    if (ageH >= 20) { await q("UPDATE shadow SET ret_4h=coalesce(ret_4h,$2), ret_1d=$2, done=true WHERE id=$1", [r.id, ret]); done++; }
    else if (r.ret_4h == null) await q("UPDATE shadow SET ret_4h=$2 WHERE id=$1", [r.id, ret]);
  }
  return { checked: rows.length, done };
}

export async function shadowSummary() {
  return q<any>(`SELECT cls, count(*)::int n, count(*) FILTER (WHERE coalesce(ret_1d, ret_4h) IS NOT NULL)::int measured,
      avg(coalesce(ret_1d, ret_4h)) mean_ret, (count(*) FILTER (WHERE coalesce(ret_1d, ret_4h) > 0))::float / NULLIF(count(*) FILTER (WHERE coalesce(ret_1d, ret_4h) IS NOT NULL), 0) win_rate
    FROM shadow GROUP BY cls ORDER BY n DESC`);
}

export async function learnTable() {
  return q<any>("SELECT dim, bucket, alpha, beta, n FROM learn_stats WHERE n > 0 ORDER BY dim, n DESC");
}
export async function tuneLog() {
  return q<any>("SELECT id, created_at, note FROM config_versions WHERE source='auto-learn' ORDER BY id DESC LIMIT 8");
}

// ---------- 4. bounded auto-tuning of the technical settings ----------
// Runs at most every 6 hours. Needs real samples before it moves anything, moves one notch at a time, stays inside fixed bounds,
// and every change is saved as a visible rules version. It never touches the hard rules or anything Karthik can set by email.
export async function tuneParams(): Promise<string[]> {
  if (!(await claim("tune", 6 * 3600, "auto-tune"))) return [];
  const { config: cur } = await getConfig();
  const next: Config = { ...cur };
  const notes: string[] = [];

  const closed = await q<any>("SELECT stop_pct, target_pct, mfe_pct, mae_pct, ret_pct, exit_reason FROM trades WHERE status='closed' AND mfe_pct IS NOT NULL AND stop_pct IS NOT NULL");
  if (closed.length >= 6) {
    const reachedTarget = closed.filter((t) => Number(t.mfe_pct) >= Number(t.target_pct)).length / closed.length;
    const meanMfeShare = avg(closed.map((t) => Math.max(0, Number(t.mfe_pct)) / Number(t.target_pct)));
    if (reachedTarget < 0.2 && meanMfeShare >= 0.6 && cur.atr_target_mult > 1.5) { next.atr_target_mult = +(cur.atr_target_mult - 0.25).toFixed(2); notes.push(`Target distance ${cur.atr_target_mult} to ${next.atr_target_mult} x ATR: only ${(reachedTarget * 100).toFixed(0)}% of ${closed.length} trades reached the target although they got ${(meanMfeShare * 100).toFixed(0)}% of the way on average`); }
    else if (reachedTarget > 0.55 && cur.atr_target_mult < 3.5) { next.atr_target_mult = +(cur.atr_target_mult + 0.25).toFixed(2); notes.push(`Target distance ${cur.atr_target_mult} to ${next.atr_target_mult} x ATR: ${(reachedTarget * 100).toFixed(0)}% of ${closed.length} trades reached the target, so there is room to aim higher`); }
    const stopped = closed.filter((t) => /stop loss/i.test(String(t.exit_reason))).length / closed.length;
    const winners = closed.filter((t) => Number(t.ret_pct) > 0);
    const winnersMae = winners.length >= 3 ? avg(winners.map((t) => Math.abs(Math.min(0, Number(t.mae_pct))) / Number(t.stop_pct))) : 0;
    if (stopped > 0.5 && winnersMae > 0.6 && cur.atr_stop_mult < 2.0) { next.atr_stop_mult = +(cur.atr_stop_mult + 0.1).toFixed(2); notes.push(`Stop distance ${cur.atr_stop_mult} to ${next.atr_stop_mult} x ATR: ${(stopped * 100).toFixed(0)}% of trades were stopped out and winners dipped ${(winnersMae * 100).toFixed(0)}% of the way to the stop first`); }
    else if (stopped < 0.15 && winnersMae < 0.3 && cur.atr_stop_mult > 1.0) { next.atr_stop_mult = +(cur.atr_stop_mult - 0.1).toFixed(2); notes.push(`Stop distance ${cur.atr_stop_mult} to ${next.atr_stop_mult} x ATR: few stop-outs and winners barely dipped, so a tighter stop costs little`); }
  }

  const dt = await q<any>("SELECT count(*)::int n, avg(ret_1d) m, (count(*) FILTER (WHERE ret_1d > 0))::float / NULLIF(count(*),0) w FROM shadow WHERE cls='downtrend' AND ret_1d IS NOT NULL");
  if (dt[0].n >= 6) {
    const m = Number(dt[0].m), w = Number(dt[0].w);
    if (m >= 1 && w >= 0.6 && cur.trend_gate_pct < 12) { next.trend_gate_pct = +(cur.trend_gate_pct + 1.5).toFixed(1); notes.push(`Downtrend filter ${cur.trend_gate_pct}% to ${next.trend_gate_pct}% below the 50-day average: the ${dt[0].n} stocks it rejected rose ${m.toFixed(1)}% on average (${(w * 100).toFixed(0)}% up)`); }
    else if (m <= -1 && w <= 0.4 && cur.trend_gate_pct > 3) { next.trend_gate_pct = +(cur.trend_gate_pct - 1).toFixed(1); notes.push(`Downtrend filter ${cur.trend_gate_pct}% to ${next.trend_gate_pct}%: the ${dt[0].n} stocks it rejected fell ${m.toFixed(1)}% on average, so the filter is earning its keep`); }
  }

  if (notes.length) {
    const id = await saveConfig(next, "auto-learn", notes.join(" | ").slice(0, 600));
    for (const n of notes) await q("INSERT INTO decisions(outcome, reason) VALUES ('learned',$1)", [`Rules v${id}: ${n}`]);
    await log("info", `auto-tune: ${notes.join(" | ")}`);
  }
  return notes;
}

// ---------- 5. the investment memo written for every trade at entry ----------
export function buildMemo(p: {
  ticker: string; sector: string; headline: string; rationale: string; eventClass: string; source: string; trustPct: number; newsAgeMin: number;
  confidence: number; materiality: number; ta: TA | null; price: number; dayMovePct: number | null; qty: number; value: number; equity: number;
  stopPct: number; targetPct: number; stopPrice: number; targetPrice: number; volScale: number; convictionScale: number; sourceTier: string;
  learnedMult: number; learnedNotes: string[]; sectorExposurePct: number; riskUsd: number; bracket: boolean; cfg: Config; selectionNotes?: string[];
}): string {
  const rr = p.targetPct / p.stopPct;
  const age = p.newsAgeMin < 90 ? `${Math.round(p.newsAgeMin)} minutes` : `${(p.newsAgeMin / 60).toFixed(1)} hours`;
  const conviction = p.confidence >= 0.8 && p.materiality >= 7 ? "A (high)" : p.confidence >= 0.7 ? "B (solid)" : "C (moderate)";
  const risks: string[] = [];
  if (p.dayMovePct != null && p.dayMovePct > 2) risks.push(`already up ${p.dayMovePct.toFixed(1)}% today, so part of the move may be priced in`);
  if (p.ta?.rsi != null && p.ta.rsi > 65) risks.push(`momentum is already elevated (RSI ${p.ta.rsi.toFixed(0)})`);
  if (p.ta && p.ta.atrPct > 4) risks.push(`high volatility (${p.ta.atrPct.toFixed(1)}% daily range), so the position was cut to ${(p.volScale * 100).toFixed(0)}% of normal size`);
  if (p.newsAgeMin > 180) risks.push(`the news is ${age} old and may be absorbed`);
  if (/analyst/.test(p.eventClass)) risks.push("analyst-driven moves tend to fade within a day or two");
  if (p.sectorExposurePct > 20) risks.push(`${p.sector} is ${p.sectorExposurePct.toFixed(0)}% of the portfolio after this trade`);
  risks.push("an overnight gap can jump past the stop, which then fills at the next available price");
  const lines = [
    `THESIS: ${p.rationale}`,
    `CATALYST: ${p.eventClass} reported by ${p.source} (${p.sourceTier}) ${age} before entry. Signal confidence ${(p.confidence * 100).toFixed(0)}%, materiality ${p.materiality}/10, source trust ${p.trustPct.toFixed(0)}%. Conviction grade ${conviction}.`,
    p.ta ? `TECHNICALS: typical daily range ${p.ta.atrPct.toFixed(1)}%${p.ta.rsi != null ? `, RSI ${p.ta.rsi.toFixed(0)}` : ""}${p.ta.sma50 ? `, ${((p.price / p.ta.sma50 - 1) * 100).toFixed(1)}% vs 50-day average` : ""}${p.dayMovePct != null ? `, ${p.dayMovePct >= 0 ? "+" : ""}${p.dayMovePct.toFixed(1)}% today` : ""}.` : "TECHNICALS: not enough price history, default levels used.",
    `RISK / REWARD: buy about $${p.price.toFixed(2)}, stop $${p.stopPrice.toFixed(2)} (-${p.stopPct}%), target $${p.targetPrice.toFixed(2)} (+${p.targetPct}%), reward-to-risk ${rr.toFixed(1)} to 1. Loss if stopped out about $${p.riskUsd.toFixed(0)} (${((p.riskUsd / p.equity) * 100).toFixed(2)}% of the portfolio).`,
    `SIZING: ${p.qty} shares, $${p.value.toFixed(0)} (${((p.value / p.equity) * 100).toFixed(1)}% of the portfolio). Base ${p.cfg.target_position_pct}% scaled by conviction x${p.convictionScale.toFixed(2)}, volatility x${p.volScale.toFixed(2)}${p.learnedMult !== 1 ? `, learned from our own trades x${p.learnedMult.toFixed(2)}` : ""}, and capped so a stop-out costs at most ${p.cfg.risk_per_trade_pct}% of the portfolio.`,
    p.selectionNotes?.length ? `SELECTION CHECKS: ${p.selectionNotes.join("; ")}.` : "",
    p.learnedNotes.length ? `WHAT WE HAVE LEARNED: ${p.learnedNotes.slice(0, 4).join("; ")}.` : "WHAT WE HAVE LEARNED: no closed history for these conditions yet, so the sizing is neutral.",
    `EXIT PLAN: ${p.bracket ? "stop and target are placed at the broker" : "stop and target are watched by the system"}; the stop moves to breakeven after +${p.cfg.trail_after_r}x the stop distance, then trails the high; sold on adverse news, if the idea shows no follow-through after a day, by day ${p.cfg.force_close_after_days + 1} at the latest, and on 18 Dec before the close.`,
    `KEY RISKS: ${risks.join("; ")}.`,
  ];
  return lines.filter(Boolean).join("\n");
}
