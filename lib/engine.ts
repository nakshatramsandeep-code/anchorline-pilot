import * as A from "./alpaca";
import { q, log } from "./db";
import { Config } from "./config";
import { checkUrl } from "./news";
import { sectorOf, inUniverse } from "./universe";
import { etParts, hm } from "./time";
import { getTA, levels, TA } from "./ta";
import { tierOf, corroborated, backupLinks, dataProblem } from "./reliability";
import { eventPrior, pricedInCue, reactionSinceNews, reactionLimit, getBackdrop, sectorMult, rvolOf, rvolMult, rvolLabel, LIQ_MIN_DOLLARS, ANALYST_MIN_CONF, Backdrop } from "./select";
import { featuresOf, loadStats, adjustFor, applyEvidence, recordShadow, buildMemo, Features } from "./learn";

const round2 = (n: number) => Math.round(n * 100) / 100;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const PILOT_START = process.env.PILOT_START || "2026-12-14";
// Open-ended: the system keeps running until PILOT_END is set to a date (then it stops entering, flattens that day and ends).
// The 3-trading-day holding limit applies either way.
export const PILOT_END = process.env.PILOT_END || "2099-12-31";
export const CASE_WRAP_DATE = "2026-12-18"; // the case's last day: a closing report is sent this evening, nothing is closed because of it

export type Ctx = {
  cfg: Config;
  clock: { is_open: boolean };
  account: A.Account;
  positions: A.Position[];
  etDate: string;
  etMin: number;
  equity: number;
};

// ---------- source trust (learning loop) ----------
const PRIORS: Record<string, [number, number]> = { "sec:8-K": [3, 2] };
export async function getSource(key: string) {
  const [a, b] = PRIORS[key] ?? [2, 2];
  await q("INSERT INTO sources(key, alpha, beta) VALUES ($1,$2,$3) ON CONFLICT (key) DO NOTHING", [key, a, b]);
  const r = await q<any>("SELECT * FROM sources WHERE key=$1", [key]);
  const s = r[0];
  return { ...s, trust: s.alpha / (s.alpha + s.beta) } as { key: string; alpha: number; beta: number; n: number; trust: number };
}

// ---------- learning loop ----------
// A source is judged by how its trades are doing right now, not only after they close. Each trade contributes one unit of
// evidence to its source: 1 = a full win (up by its stop distance or more), 0 = a full loss, 0.5 = flat. While the trade is
// open the evidence is refreshed from the live price (the source's score moves by the CHANGE, so nothing is counted twice);
// at the close the final result settles it.
const evidence = (retPct: number, stopPct: number) => Math.min(1, Math.max(0, 0.5 + retPct / (2 * Math.max(stopPct, 0.5))));
export const LEARN_AFTER_MIN = 60;   // ignore the first hour: early price noise says nothing about a source

async function learnTrade(t: any, retPct: number, final: boolean) {
  if (!t.source_key) return;
  await getSource(t.source_key);
  const s = evidence(retPct, Number(t.stop_pct ?? 2.5));
  const prev = t.learn_s == null ? null : Number(t.learn_s);
  const d = prev == null ? s : s - prev;
  if (prev != null && !final && Math.abs(d) < 0.01) return;   // no meaningful change
  const win = final && retPct > 0.2 ? 1 : 0, loss = final && retPct < -0.2 ? 1 : 0;
  await q(
    `UPDATE sources SET alpha = alpha + $2, beta = beta + $3, n = n + $4, wins = wins + $5, losses = losses + $6, updated_at = now() WHERE key = $1`,
    [t.source_key, d, prev == null ? 1 - s : -d, prev == null ? 1 : 0, win, loss],
  );
  await q("UPDATE trades SET learn_s=$2 WHERE id=$1", [t.id, s]);
  await applyEvidence(t.features, s, prev).catch((e) => log("warn", `feature learning: ${e.message}`));
  if (final) await q("UPDATE trades SET mfe_pct = GREATEST(coalesce(mfe_pct, 0), $2::float8), mae_pct = LEAST(coalesce(mae_pct, 0), $2::float8) WHERE id=$1", [t.id, retPct]).catch(() => {});
}
const learn = (t: any, retPct: number) => learnTrade(t, retPct, true);

async function learnLive(t: any, pos: A.Position | undefined) {
  if (!pos || !t.entry_price || !t.opened_at) return;
  if (Date.now() - new Date(t.opened_at).getTime() < LEARN_AFTER_MIN * 60e3) return;
  await learnTrade(t, (Number(pos.current_price) / Number(t.entry_price) - 1) * 100, false);
}

// ---------- helpers ----------
async function tradingDaysHeld(entryDate: string | Date | null, today: string): Promise<number> {
  if (!entryDate) return 0;
  const e = typeof entryDate === "string" ? entryDate.slice(0, 10) : entryDate.toISOString().slice(0, 10);
  if (e >= today) return 0;
  const cal = await A.getCalendar(e, today);
  return cal.filter((d) => d.date > e && d.date <= today).length;
}

const isoDateET = (iso: string) => etParts(new Date(iso)).date;

async function liquidateRequested(): Promise<boolean> {
  const r = await q("SELECT 1 FROM job_runs WHERE key='liquidate_pending'");
  return r.length > 0;
}

// ---------- monitor: settle fills and manage exits ----------
export async function monitor(ctx: Ctx) {
  const trades = await q<any>("SELECT * FROM trades WHERE status IN ('entering','open','exiting') ORDER BY id");
  const out = { settled: 0, exits_requested: 0, closed: 0 };
  const liquidate = await liquidateRequested();
  const posMap = new Map(ctx.positions.map((p) => [p.symbol, p]));
  for (const t of trades) {
    try {
      if (t.status === "entering") { await settleEntry(t, ctx); out.settled++; }
      else if (t.status === "exiting") { if (await settleExit(t)) out.closed++; }
      else if (t.status === "open") {
        const pos0 = posMap.get(t.ticker);
        if (await reconcileBracket(t, ctx)) { out.closed++; continue; }   // the broker's stop or target already closed it
        await manageTrail(t, pos0, ctx);                                  // track the high and ratchet the stop up
        const fresh = (await q<any>("SELECT * FROM trades WHERE id=$1", [t.id]))[0] ?? t;
        await learnLive(fresh, pos0).catch((e) => log("warn", `learn ${t.ticker}: ${e.message}`));
        const reason = await exitReason(fresh, ctx, posMap.get(t.ticker), liquidate);
        if (reason === "__missing__") {
          await q("UPDATE trades SET status='closed', closed_at=now(), exit_reason='position no longer in account' WHERE id=$1", [t.id]);
        } else if (reason && ctx.clock.is_open) { if (await requestExit(fresh, reason, posMap.get(t.ticker))) out.exits_requested++; }
      }
    } catch (e: any) { await log("error", `monitor trade ${t.id} ${t.ticker}: ${e.message}`); }
  }
  if (liquidate) {
    const left = await q("SELECT 1 FROM trades WHERE status IN ('entering','open','exiting') LIMIT 1");
    if (!left.length) await q("DELETE FROM job_runs WHERE key='liquidate_pending'");
  }
  return out;
}

async function settleEntry(t: any, ctx: Ctx) {
  let order: A.Order | null = null;
  try { order = t.entry_order_id ? await A.getOrder(t.entry_order_id) : await A.getOrderByClientId(`anch-e-${t.signal_id}`); } catch (e: any) {
    if (e.status === 404) { await q("UPDATE trades SET status='failed', exit_reason='order never reached broker' WHERE id=$1", [t.id]); return; }
    throw e;
  }
  const filled = Number(order.filled_qty || 0);
  if (order.status === "filled" || (filled > 0 && ["canceled", "expired"].includes(order.status))) {
    await q(
      `UPDATE trades SET status='open', entry_order_id=$2, qty=$3, entry_price=$4, opened_at=$5, entry_date=$6 WHERE id=$1`,
      [t.id, order.id, filled, Number(order.filled_avg_price), order.filled_at, isoDateET(order.filled_at || new Date().toISOString())],
    );
  } else if (["canceled", "expired", "rejected"].includes(order.status)) {
    await q("UPDATE trades SET status='failed', exit_reason=$2 WHERE id=$1", [t.id, `entry order ${order.status}`]);
    await q("UPDATE signals SET status='new', status_reason='entry order failed, retry allowed' WHERE id=$1", [t.signal_id]);
  } else if (Date.now() - new Date(t.created_at).getTime() > 6 * 3600e3) {
    await A.cancelOrder(order.id);
  }
}

// Protective orders live at the broker (bracket: stop-loss + take-profit, one cancels the other). If one filled, record the close here.
async function reconcileBracket(t: any, ctx: Ctx): Promise<boolean> {
  if (!t.bracket || !t.entry_order_id) return false;
  let parent: A.Order;
  try { parent = await A.getOrderNested(t.entry_order_id); } catch { return false; }
  const legs = parent.legs ?? [];
  const stopLeg = legs.find((l) => /stop/.test(l.type ?? ""));
  const tpLeg = legs.find((l) => l.type === "limit");
  if ((stopLeg && stopLeg.id !== t.stop_leg_id) || (tpLeg && tpLeg.id !== t.tp_leg_id)) {
    await q("UPDATE trades SET stop_leg_id=$2, tp_leg_id=$3 WHERE id=$1", [t.id, stopLeg?.id ?? t.stop_leg_id, tpLeg?.id ?? t.tp_leg_id]);
    t.stop_leg_id = stopLeg?.id ?? t.stop_leg_id;
  }
  for (const [leg, kind] of [[stopLeg, "stop"], [tpLeg, "target"]] as const) {
    if (leg?.status !== "filled") continue;
    const px = Number(leg.filled_avg_price);
    const entry = Number(t.entry_price);
    const ret = (px / entry - 1) * 100, pnl = (px - entry) * t.qty;
    const reason = kind === "target" ? `take profit hit at $${px.toFixed(2)} (broker order, ${ret >= 0 ? "+" : ""}${ret.toFixed(2)}%)`
      : px >= entry ? `trailing stop hit at $${px.toFixed(2)} (broker order, gain protected: ${ret >= 0 ? "+" : ""}${ret.toFixed(2)}%)`
      : `stop loss hit at $${px.toFixed(2)} (broker order, ${ret.toFixed(2)}%)`;
    await q("UPDATE trades SET status='closed', exit_price=$2, closed_at=$3, pnl=$4, ret_pct=$5, exit_reason=$6, exit_order_id=$7 WHERE id=$1 AND status='open'",
      [t.id, px, leg.filled_at ?? new Date().toISOString(), pnl, ret, reason.slice(0, 300), leg.id]);
    await learn(t, ret);
    return true;
  }
  if (legs.length && legs.every((l) => ["canceled", "expired", "rejected"].includes(l.status))) {
    await q("UPDATE trades SET bracket=false WHERE id=$1", [t.id]);
    await log("warn", `trade ${t.id} ${t.ticker}: broker protective orders are gone; software stops take over`);
    t.bracket = false;
  }
  return false;
}

// Stop management: breakeven after a gain of trail_after_r x the stop distance, then a trailing stop that only ever moves up.
async function manageTrail(t: any, pos: A.Position | undefined, ctx: Ctx) {
  if (!pos || !t.entry_price) return;
  const price = Number(pos.current_price), entry = Number(t.entry_price);
  const hwm = Math.max(Number(t.hwm_price ?? entry), price);
  const lwm = Math.min(Number(t.lwm_price ?? entry), price);
  await q("UPDATE trades SET hwm_price=$2, lwm_price=$3, mfe_pct=$4, mae_pct=$5 WHERE id=$1", [t.id, hwm, lwm, (hwm / entry - 1) * 100, (lwm / entry - 1) * 100]);
  const stopPct = Number(t.stop_pct ?? ctx.cfg.stop_loss_pct);
  const stop = Number(t.stop_price ?? entry * (1 - stopPct / 100));
  const gain = (hwm / entry - 1) * 100;
  let next = stop;
  if (gain >= ctx.cfg.trail_after_r * stopPct) next = Math.max(next, entry * 1.001);
  if (gain >= 1.5 * ctx.cfg.trail_after_r * stopPct) next = Math.max(next, hwm * (1 - stopPct / 100));
  next = round2(next);
  if (next < stop * 1.001 || next >= price * 0.999) return;      // only raise it, and keep it below the market
  if (t.bracket && t.stop_leg_id) {
    try { await A.replaceOrder(t.stop_leg_id, { stop_price: next.toFixed(2) }); }
    catch (e: any) { await log("warn", `trail ${t.ticker}: could not move the broker stop: ${e.message}`); return; }
  }
  await q("UPDATE trades SET stop_price=$2, hwm_price=$3 WHERE id=$1", [t.id, next, hwm]);
  await q("INSERT INTO decisions(ticker, outcome, reason) VALUES ($1,'managed',$2)", [t.ticker, `Stop raised to $${next.toFixed(2)} (from $${stop.toFixed(2)}): price reached $${hwm.toFixed(2)}, ${gain.toFixed(1)}% above entry. ${t.bracket ? "Broker order updated." : "Software stop."}`]);
}

async function exitReason(t: any, ctx: Ctx, pos: A.Position | undefined, liquidate: boolean): Promise<string | null> {
  if (!pos) return "__missing__";
  if (t.exit_requested_at && t.exit_reason) return t.exit_reason; // retry a previously requested exit
  const price = Number(pos.current_price), entry = Number(t.entry_price);
  const ret = (price / entry - 1) * 100;
  const held = await tradingDaysHeld(t.entry_date, ctx.etDate);
  const cfg = ctx.cfg;
  if (liquidate) return "manual instruction: liquidate all positions";
  if (ctx.etDate > PILOT_END) return "pilot window over";
  if (ctx.etDate === PILOT_END && ctx.etMin >= hm(15, 15)) return "pilot ends today: flatten before the close";
  if (held >= cfg.max_hold_days) return `deadline: ${held} trading days held (limit ${cfg.max_hold_days})`;
  const stopPx = t.stop_price ? Number(t.stop_price) : entry * (1 - cfg.stop_loss_pct / 100);
  const tgtPx = t.target_price ? Number(t.target_price) : entry * (1 + cfg.take_profit_pct / 100);
  if (!t.bracket) {
    // No broker-side orders for this trade: the software watches the levels.
    if (price <= stopPx) return `${stopPx >= entry ? "trailing stop" : "stop loss"} hit ($${price.toFixed(2)} vs stop $${stopPx.toFixed(2)}, ${ret.toFixed(2)}%)`;
    if (price >= tgtPx) return `take profit hit ($${price.toFixed(2)} vs target $${tgtPx.toFixed(2)}, ${ret.toFixed(2)}%)`;
  } else if (price <= stopPx * 0.99) {
    return `stop breached ($${price.toFixed(2)} well below stop $${stopPx.toFixed(2)}) but the broker order has not filled: closing at market`;
  }
  if (cfg.no_follow_through_exit && held >= 1 && ctx.etMin >= hm(10, 30) && ret <= -0.3 && Number(t.mfe_pct ?? 0) < 0.5)
    return `no follow-through: the stock never moved our way (best +${Number(t.mfe_pct ?? 0).toFixed(2)}%) and is ${ret.toFixed(2)}% after ${held} day(s), so the news thesis is not playing out; cutting early instead of waiting for the stop`;
  if (held >= cfg.force_close_after_days && ctx.etMin >= hm(15, 0)) return `time stop: day ${held} of max ${cfg.max_hold_days}, closing before the deadline`;
  if (Number(pos.market_value) > (cfg.max_position_pct / 100) * ctx.equity) return `position above ${cfg.max_position_pct}% cap`;
  const adverse = await q<any>(
    `SELECT s.id, s.rationale FROM signals s JOIN news_items n ON n.id = s.news_id
     WHERE s.ticker=$1 AND s.direction='bearish' AND s.confidence >= 0.65 AND s.materiality >= 5
       AND s.status='new' AND n.published_at > $2 LIMIT 1`,
    [t.ticker, t.opened_at ?? t.created_at],
  );
  if (adverse.length) { await q("UPDATE signals SET status='used', status_reason='triggered exit' WHERE id=$1", [adverse[0].id]); return `adverse news: ${adverse[0].rationale}`; }
  if (cfg.banned_tickers.includes(t.ticker) || cfg.banned_sectors.includes(sectorOf(t.ticker))) return "ticker/sector banned by new instruction";
  return null;
}

async function requestExit(t: any, reason: string, pos: A.Position | undefined): Promise<boolean> {
  const attempt = (t.exit_attempt ?? 0) + 1;
  // Mark intent first so a crash can never lead to a duplicate (short-creating) sell.
  const upd = await q(
    "UPDATE trades SET status='exiting', exit_reason=$2, exit_requested_at=now(), exit_attempt=$3 WHERE id=$1 AND status='open' RETURNING id",
    [t.id, reason.slice(0, 300), attempt],
  );
  if (!upd.length) return false;
  const held = pos ? Math.floor(Number(pos.qty)) : t.qty;
  const qty = Math.min(t.qty, held);
  if (qty < 1) { await q("UPDATE trades SET status='open' WHERE id=$1", [t.id]); return false; }
  const open = (await A.getOrders("open", 100)).filter((o) => o.symbol === t.ticker && o.side === "sell");
  for (const o of open) await A.cancelOrder(o.id);
  if (open.length) await sleep(900);   // let the broker release the shares held by the protective orders
  const cid = `anch-x-${t.id}-${attempt}`;
  try {
    const o = await A.submitOrder({ symbol: t.ticker, qty, side: "sell", client_order_id: cid });
    await q("UPDATE trades SET exit_order_id=$2 WHERE id=$1", [t.id, o.id]);
  } catch (e: any) {
    if (e.status === 422 || e.status === 403) {
      try { const o = await A.getOrderByClientId(cid); await q("UPDATE trades SET exit_order_id=$2 WHERE id=$1", [t.id, o.id]); return true; } catch {}
    }
    await q("UPDATE trades SET status='open' WHERE id=$1", [t.id]);
    throw e;
  }
  await new Promise((r) => setTimeout(r, 1500));
  const fresh = (await q<any>("SELECT * FROM trades WHERE id=$1", [t.id]))[0];
  await settleExit(fresh).catch(() => {});
  return true;
}

async function settleExit(t: any): Promise<boolean> {
  let order: A.Order;
  try { order = t.exit_order_id ? await A.getOrder(t.exit_order_id) : await A.getOrderByClientId(`anch-x-${t.id}-${t.exit_attempt}`); }
  catch (e: any) { if (e.status === 404) { await q("UPDATE trades SET status='open' WHERE id=$1", [t.id]); return false; } throw e; }
  if (order.status === "filled") {
    const px = Number(order.filled_avg_price);
    const pnl = (px - t.entry_price) * t.qty, ret = (px / t.entry_price - 1) * 100;
    await q("UPDATE trades SET status='closed', exit_order_id=$2, exit_price=$3, closed_at=$4, pnl=$5, ret_pct=$6 WHERE id=$1",
      [t.id, order.id, px, order.filled_at, pnl, ret]);
    await learn(t, ret);
    return true;
  }
  if (["canceled", "expired", "rejected"].includes(order.status)) {
    await q("UPDATE trades SET status='open' WHERE id=$1", [t.id]); // exit_requested_at stays set -> retried next tick
  }
  return false;
}

// ---------- decide: turn signals into trades, with every guardrail in code ----------
type Gate = { ok: true } | { ok: false; reason: string; permanent: boolean };

export async function decide(ctx: Ctx) {
  const cfg = ctx.cfg;
  const res = { considered: 0, traded: 0, rejected: 0, deferred: 0, note: "" };
  if (cfg.trading_paused) { res.note = "entries paused by instruction"; return res; }
  if (!ctx.clock.is_open) { res.note = "market closed"; return res; }
  if (ctx.etDate < PILOT_START || ctx.etDate > PILOT_END) { res.note = "outside pilot window"; return res; }
  if (ctx.etMin < hm(9, 35)) { res.note = "waiting for the opening volatility to settle (09:35 ET)"; return res; }
  const cutoff = ctx.etDate === PILOT_END ? hm(14, 30) : hm(15, 30); // only an explicit PILOT_END stops entries early on its last day
  if (ctx.etMin >= cutoff) { res.note = "too close to the close for new entries"; return res; }
  if (ctx.account.trading_blocked) { res.note = "account trading blocked"; return res; }

  await q("UPDATE signals SET status='expired', status_reason='news older than 18h' WHERE status='new' AND news_id IN (SELECT id FROM news_items WHERE published_at < now() - interval '18 hours')");
  const cands = await q<any>(
    `SELECT s.*, n.url, n.headline, n.summary, n.source_key, n.published_at FROM signals s JOIN news_items n ON n.id = s.news_id
     WHERE s.status='new' AND s.direction='bullish' ORDER BY s.confidence DESC, s.materiality DESC LIMIT 25`,
  );
  if (!cands.length) { res.note = "no pending bullish signals"; return res; }

  const [{ c: todayCount }] = await q<{ c: string }>(
    "SELECT count(*)::text c FROM trades WHERE status <> 'failed' AND (created_at AT TIME ZONE 'America/New_York')::date = $1::date", [ctx.etDate]);
  let tradesToday = Number(todayCount);
  const openTrades = await q<any>("SELECT ticker, qty, entry_price, size_value, stop_pct, stop_price FROM trades WHERE status IN ('entering','open','exiting')");
  const riskOf = (t: any) => (t.entry_price && t.stop_price ? Math.max(0, (Number(t.entry_price) - Number(t.stop_price)) * Number(t.qty)) : Number(t.size_value ?? 0) * Number(t.stop_pct ?? cfg.stop_loss_pct) / 100);
  let heat = openTrades.reduce((a, t) => a + riskOf(t), 0);
  const sectorVal = new Map<string, number>();
  for (const p of ctx.positions) sectorVal.set(sectorOf(p.symbol), (sectorVal.get(sectorOf(p.symbol)) ?? 0) + Math.abs(Number(p.market_value)));
  const stats = await loadStats().catch(() => new Map());
  let openCount = openTrades.length;
  let cash = Number(ctx.account.cash);
  let gross = ctx.positions.reduce((s, p) => s + Math.abs(Number(p.market_value)), 0);
  const heldSymbols = new Set([...ctx.positions.map((p) => p.symbol), ...openTrades.map((t) => t.ticker)]);

  const backdrop: Backdrop | null = await getBackdrop(ctx.etDate, ctx.etMin).catch(() => null);
  // rank by confidence x materiality x source trust x how much this kind of event usually moves a stock
  const ranked: any[] = [];
  for (const s of cands) {
    const src = await getSource(s.source_key);
    const prior = eventPrior(s.event_type, s.headline);
    ranked.push({ ...s, trust: src.trust, srcN: src.n, prior, score: s.confidence * (s.materiality / 10) * (0.5 + src.trust) * prior.w });
  }
  ranked.sort((a, b) => b.score - a.score);
  const snaps = await A.getSnapshots([...new Set(ranked.slice(0, 15).map((s) => s.ticker))]);

  for (const s of ranked.slice(0, 15)) {
    res.considered++;
    const ta = await getTA(s.ticker, ctx.etDate).catch(() => null);
    const px0 = snaps[s.ticker]?.latestTrade?.p;
    const prevClose = snaps[s.ticker]?.prevDailyBar?.c;
    const features: Features = px0
      ? featuresOf({ eventType: s.event_type ?? "", headline: s.headline, sector: sectorOf(s.ticker), ta, price: px0, dayMovePct: prevClose ? (px0 / prevClose - 1) * 100 : null,
          newsAgeMin: (Date.now() - new Date(s.published_at).getTime()) / 60e3, confidence: s.confidence, etMin: ctx.etMin })
      : {};
    const verdict = await gate(s, cfg, snaps[s.ticker], heldSymbols, ta, backdrop, ctx.etMin);
    if (!verdict.ok) {
      if (verdict.permanent) {
        await recordShadow({ signalId: s.id, ticker: s.ticker, reason: verdict.reason, price0: px0, features }).catch(() => {});
        await q("UPDATE signals SET status='rejected', status_reason=$2 WHERE id=$1", [s.id, verdict.reason]);
        await q("INSERT INTO decisions(ticker, signal_id, outcome, reason) VALUES ($1,$2,'rejected',$3)", [s.ticker, s.id, verdict.reason]);
        res.rejected++;
      } else res.deferred++;
      continue;
    }
    // capacity checks (deferred, not permanent)
    if (tradesToday >= cfg.max_new_trades_per_day) { res.deferred++; res.note = "daily trade limit reached"; break; }
    if (openCount >= cfg.max_open_positions) { res.deferred++; res.note = "max open positions reached"; break; }
    const snap = snaps[s.ticker]!;
    const px = snap.latestQuote?.ap || snap.latestTrade!.p;
    const adj = adjustFor(features, stats);
    if (adj.block) {
      const why = `${adj.block}`;
      await q("UPDATE signals SET status='rejected', status_reason=$2 WHERE id=$1", [s.id, why]);
      await q("INSERT INTO decisions(ticker, signal_id, outcome, reason) VALUES ($1,$2,'rejected',$3)", [s.ticker, s.id, why]);
      await recordShadow({ signalId: s.id, ticker: s.ticker, reason: why, price0: px0, features }).catch(() => {});
      res.rejected++; continue;
    }
    const scale = Math.min(1, Math.max(0.25, (0.4 + 0.6 * s.confidence) * (0.5 + s.trust)));
    // Volatility: stop and target come from the stock's own daily range; calmer stocks get tighter levels, wilder stocks a smaller position.
    const L = levels(ta?.atrPct ?? null, cfg);
    const volScale = ta ? Math.min(1, Math.max(0.4, 2 / ta.atrPct)) : 1;
    const sector0 = sectorOf(s.ticker);
    const rvol = rvolOf(snap.dailyBar?.v, ta?.avgVol20, ctx.etMin);
    const secM = sectorMult(backdrop, sector0);
    const selMult = Math.min(1.1, Math.max(0.4, (s.prior?.size ?? 1) * (backdrop?.sizeMult ?? 1) * secM.mult * rvolMult(rvol)));
    if (backdrop) features.market = backdrop.level;
    features.volume = rvolLabel(rvol);
    const selNotes = [
      `event type "${s.prior?.cls ?? "other"}" weight x${(s.prior?.w ?? 1).toFixed(2)}`,
      s._sel?.reaction ? `price ${s._sel.reaction.pct >= 0 ? "+" : ""}${s._sel.reaction.pct.toFixed(1)}% since ${s._sel.reaction.basis}, so not yet priced in` : "move since the news could not be measured",
      ta?.dollarVol20 != null ? `liquidity ok ($${(ta.dollarVol20 / 1e6).toFixed(1)}M average daily dollar volume)` : "",
      rvol != null ? `volume today ${rvol.toFixed(1)}x normal` : "",
      backdrop ? backdrop.text : "",
      secM.note,
      selMult !== 1 ? `selection sizing x${selMult.toFixed(2)}` : "",
    ].filter(Boolean);
    let value = (cfg.target_position_pct / 100) * ctx.equity * scale * volScale * adj.mult * selMult;   // adj.mult: bounded +/-25% from what our own trades taught us
    value = Math.min(value, (cfg.risk_per_trade_pct / 100) * ctx.equity / (L.stopPct / 100));   // a stop-out costs at most risk_per_trade_pct of the portfolio
    value = Math.min(value, (cfg.max_position_pct / 100) * ctx.equity * 0.95);
    const maxByCash = cash - (cfg.cash_buffer_pct / 100) * ctx.equity;
    const maxByGross = (cfg.max_gross_exposure_pct / 100) * ctx.equity - gross;
    value = Math.min(value, maxByCash, maxByGross);
    const qty = Math.floor(value / px);
    if (qty < 1) { res.deferred++; res.note = "not enough free cash / exposure room"; continue; }

    const notional = qty * px;
    const sector = sectorOf(s.ticker), secNow = sectorVal.get(sector) ?? 0;
    if (((secNow + notional) / ctx.equity) * 100 > cfg.max_sector_pct) { res.deferred++; res.note = `${sector} sector limit (${cfg.max_sector_pct}% of the portfolio) reached`; continue; }
    const newRisk = notional * (L.stopPct / 100);
    if (((heat + newRisk) / ctx.equity) * 100 > cfg.max_heat_pct) { res.deferred++; res.note = `portfolio risk budget (${cfg.max_heat_pct}% if every stop were hit) is used up`; continue; }
    const stopPrice = Math.min(round2(px * (1 - L.stopPct / 100)), round2(px - 0.02));
    const targetPrice = Math.max(round2(px * (1 + L.targetPct / 100)), round2(px + 0.02));
    const ins = await q<{ id: number }>(
      `INSERT INTO trades(signal_id, ticker, status, qty, size_value, source_key, source_url, headline, event_type, reason, confidence, trust_at_entry,
                          stop_pct, target_pct, stop_price, initial_stop_price, target_price, atr_pct, features)
       VALUES ($1,$2,'entering',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14,$15,$16,$17) RETURNING id`,
      [s.id, s.ticker, qty, notional, s.source_key, s.url, s.headline, s.event_type, s.rationale, s.confidence, s.trust, L.stopPct, L.targetPct, stopPrice, targetPrice, ta?.atrPct ?? null, JSON.stringify(features)],
    );
    const tradeId = ins[0].id;
    await q("UPDATE signals SET status='traded', status_reason=$2 WHERE id=$1", [s.id, `trade #${tradeId}`]);
    try {
      let order: A.Order;
      let bracket = false;
      const cid = `anch-e-${s.id}`;
      try { order = await A.submitBracket({ symbol: s.ticker, qty, client_order_id: cid, stop_price: stopPrice, limit_price: targetPrice }); bracket = true; }
      catch (e: any) {
        if (![400, 403, 422].includes(e.status)) throw e;
        try { order = await A.getOrderByClientId(cid); bracket = order.order_class === "bracket"; }   // an earlier attempt already created it
        catch {
          await log("warn", `bracket order rejected for ${s.ticker} (${e.message}); using a plain buy with software stops`);
          order = await A.submitOrder({ symbol: s.ticker, qty, side: "buy", client_order_id: cid });
        }
      }
      let memo: string | null = null;
      try {
        memo = buildMemo({
          ticker: s.ticker, sector, headline: s.headline, rationale: s.rationale, eventClass: features.event ?? "other", source: tierOf(s.source_key, s.url).host || s.source_key,
          sourceTier: tierOf(s.source_key, s.url).label, trustPct: s.trust * 100, newsAgeMin: (Date.now() - new Date(s.published_at).getTime()) / 60e3,
          confidence: s.confidence, materiality: s.materiality, ta, price: px, dayMovePct: prevClose ? (px / prevClose - 1) * 100 : null, qty, value: notional, equity: ctx.equity,
          stopPct: L.stopPct, targetPct: L.targetPct, stopPrice, targetPrice, volScale, convictionScale: scale, learnedMult: adj.mult, learnedNotes: adj.notes,
          sectorExposurePct: ((secNow + notional) / ctx.equity) * 100, riskUsd: newRisk, bracket, cfg, selectionNotes: selNotes,
        });
      } catch (e: any) { await log("warn", `memo ${s.ticker}: ${e.message}`); }
      await q("UPDATE trades SET entry_order_id=$2, bracket=$3, memo=$4, trade_no = (SELECT coalesce(max(trade_no), 0) + 1 FROM trades) WHERE id=$1", [tradeId, order.id, bracket, memo]);
      await q("INSERT INTO decisions(ticker, signal_id, outcome, reason) VALUES ($1,$2,'traded',$3)", [s.ticker, s.id,
        `BUY ${qty} ${s.ticker} (~$${notional.toFixed(0)}, ${((notional / ctx.equity) * 100).toFixed(1)}% of portfolio). Stop $${stopPrice.toFixed(2)} (-${L.stopPct}%), target $${targetPrice.toFixed(2)} (+${L.targetPct}%)${ta ? `, daily volatility ${ta.atrPct.toFixed(1)}%` : ""}, ${bracket ? "protective orders placed at the broker" : "software stops"}. ${s.rationale}${adj.mult !== 1 ? ` Sized x${adj.mult} from what our own trades have taught us.` : ""}`]);
      tradesToday++; openCount++; cash -= notional; gross += notional; heldSymbols.add(s.ticker); res.traded++;
      sectorVal.set(sector, secNow + notional); heat += newRisk;
      await new Promise((r) => setTimeout(r, 1500));
      const fresh = (await q<any>("SELECT * FROM trades WHERE id=$1", [tradeId]))[0];
      await settleEntry(fresh, ctx).catch(() => {});
    } catch (e: any) {
      await q("UPDATE trades SET status='failed', exit_reason=$2 WHERE id=$1", [tradeId, `order error: ${e.message}`.slice(0, 200)]);
      await q("UPDATE signals SET status='new', status_reason='order error, retry allowed' WHERE id=$1", [s.id]);
      await log("error", `order ${s.ticker}: ${e.message}`);
    }
  }
  return res;
}

async function gate(s: any, cfg: Config, snap: A.Snapshot | undefined, held: Set<string>, ta: TA | null = null, backdrop: Backdrop | null = null, etMin = 0): Promise<Gate> {
  const bad = (reason: string, permanent = true): Gate => ({ ok: false, reason, permanent });
  if (!inUniverse(s.ticker)) return bad("ticker not in the approved liquid-stock universe");
  if (cfg.banned_tickers.includes(s.ticker)) return bad(`${s.ticker} is banned by instruction`);
  const sector = sectorOf(s.ticker);
  if (cfg.banned_sectors.includes(sector)) return bad(`${sector} sector is banned by instruction`);
  if (cfg.allowed_sectors && !cfg.allowed_sectors.includes(sector)) return bad(`${sector} is outside the allowed sectors`);
  if (s.confidence < cfg.min_confidence) return bad(`confidence ${s.confidence.toFixed(2)} below minimum ${cfg.min_confidence}`);
  if (s.materiality < cfg.min_materiality) return bad(`materiality ${s.materiality}/10 below minimum ${cfg.min_materiality}`);
  if (s.srcN >= 5 && s.trust < 0.3) return bad(`source ${s.source_key} has low learned trust (${s.trust.toFixed(2)} after ${s.srcN} trades)`);
  if (held.has(s.ticker)) return bad(`already holding ${s.ticker}`);
  const tier = tierOf(s.source_key, s.url);
  if (tier.tier === 0) return bad(`publisher ${tier.host || s.source_key} is not on the reliable-sources list; no trade on an unverified outlet`);
  if (!snap?.latestTrade?.p) return bad("no price data available", false);
  const price = snap.latestTrade.p;
  const dp = dataProblem(snap, ta);
  if (dp) return bad(`market data not reliable: ${dp}`, false);
  if (price < 5) return bad(`price $${price} below $5 minimum`);
  const bid = snap.latestQuote?.bp, ask = snap.latestQuote?.ap;
  if (bid && ask && ask > 0 && (ask - bid) / ask > 0.01) return bad(`bid/ask spread too wide (${(((ask - bid) / ask) * 100).toFixed(2)}%)`, false);
  const prior = s.prior ?? eventPrior(s.event_type, s.headline);
  s._sel = { prior };
  if (prior.cls === "analyst action" && s.confidence < ANALYST_MIN_CONF) return bad(`analyst call with confidence ${s.confidence.toFixed(2)}: analyst opinions are usually priced in within minutes, so they need at least ${ANALYST_MIN_CONF}`);
  if (ta?.dollarVol20 != null && ta.dollarVol20 < LIQ_MIN_DOLLARS) return bad(`thinly traded: average daily dollar volume $${(ta.dollarVol20 / 1e6).toFixed(1)}M is below the $${(LIQ_MIN_DOLLARS / 1e6).toFixed(0)}M floor`);
  if (backdrop && backdrop.minConfBump > 0 && s.confidence + 1e-9 < cfg.min_confidence + backdrop.minConfBump) return bad(`market backdrop is ${backdrop.level}: only signals with confidence ${(cfg.min_confidence + backdrop.minConfBump).toFixed(2)} or more are bought today`, false);
  if (ta) {
    if (ta.sma50 && price < ta.sma50 * (1 - cfg.trend_gate_pct / 100)) return bad(`downtrend: $${price.toFixed(2)} is more than ${cfg.trend_gate_pct}% below its 50-day average ($${ta.sma50.toFixed(2)})`);
    if (ta.atrPct > 7) return bad(`too volatile: typical daily range ${ta.atrPct.toFixed(1)}% is above the pilot's 7% limit`);
    if (ta.rsi != null && ta.rsi > 80) return bad(`overbought: RSI ${ta.rsi.toFixed(0)} is above 80, chasing risk`, false);
    if (ta.sma20 && price > ta.sma20 * 1.15) return bad(`stretched: more than 15% above its 20-day average`, false);
  }
  const prev = snap.prevDailyBar?.c;
  if (prev) {
    const move = (price / prev - 1) * 100;
    if (move > cfg.max_prior_move_pct) return bad(`already up ${move.toFixed(1)}% today, news likely priced in`);
    if (move < -6) return bad(`down ${move.toFixed(1)}% today, price action contradicts the signal`);
  }
  {
    // Has the market already reacted to this news? Compare today's price with the price when the news came out.
    const cue = pricedInCue(`${s.headline ?? ""} ${String(s.summary ?? "").slice(0, 300)}`);
    const rx = await reactionSinceNews(s.ticker, s.published_at, price, prev).catch(() => null);
    const lim = reactionLimit(ta?.atrPct, cue);
    s._sel.reaction = rx;
    if (rx && rx.pct > lim) return bad(`already priced in: up ${rx.pct.toFixed(1)}% since ${rx.basis}, above the ${lim.toFixed(1)}% allowed for this stock${cue ? " (and the headline itself reports the share-price jump)" : ""}`);
    if (rx && rx.pct < -Math.max(lim, 2)) return bad(`price is down ${Math.abs(rx.pct).toFixed(1)}% since ${rx.basis}: the market disagrees with the news`);
    if (!rx && cue) return bad("the headline reports the share-price reaction and the move since the news could not be measured, so it may be priced in", false);
  }
  if (tier.tier === 3) {
    const c = await corroborated(s);
    if (!c.ok) return bad(`${tier.host} is an aggregator: waiting for a second report from a more reliable outlet before trading`, false);
  }
  let chk = await checkUrl(s.url);
  await q("UPDATE news_items SET url_status=$2, url_checked_at=now() WHERE id=$1", [s.news_id, chk.status]);
  if (!chk.ok) {
    // The original link will not open for a script. Cite a more reliable outlet that reported the same event, if its link opens.
    for (const alt of await backupLinks(s)) {
      const c2 = await checkUrl(alt.url);
      if (c2.ok) { await log("info", `${s.ticker}: original link gave HTTP ${chk.status}; citing ${alt.host} instead`); s.url = alt.url; chk = c2; break; }
    }
  }
  if (!chk.ok) return bad(`source link did not open (HTTP ${chk.status}) and no other outlet's link for the same event opens; no trade without a verifiable source`);
  return { ok: true };
}

export async function snapshotEquity(ctx: Ctx) {
  const pv = ctx.positions.reduce((s, p) => s + Number(p.market_value), 0);
  const inv = ctx.positions.reduce((s, p) => s + Number(p.cost_basis ?? Number(p.avg_entry_price) * Number(p.qty)), 0);
  await q("INSERT INTO equity_snapshots(equity, cash, positions_value, invested) VALUES ($1,$2,$3,$4)", [ctx.equity, Number(ctx.account.cash), pv, inv]);
}
