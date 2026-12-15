import { q } from "./db";
import { describeConfig } from "./config";
import { Ctx, PILOT_START, PILOT_END } from "./engine";
import { sendEmail } from "./email";
import { fmtDateLong, fmtIST, money, pct } from "./time";

const START_EQUITY = 100000;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function toHtml(lines: string[]): string {
  const body = lines.map((l) => {
    if (l.startsWith("## ")) return `<h3 style="margin:18px 0 6px;color:#14305a;border-bottom:1px solid #ddd;padding-bottom:3px">${esc(l.slice(3))}</h3>`;
    if (l.startsWith("# ")) return `<h2 style="margin:0 0 8px;color:#14305a">${esc(l.slice(2))}</h2>`;
    if (l === "") return "<div style='height:4px'></div>";
    const linked = esc(l).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
    return `<div style="margin:2px 0">${linked}</div>`;
  });
  return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.45;color:#222;max-width:720px">${body.join("")}</div>`;
}

export async function buildReport(ctx: Ctx, reportDate: string): Promise<{ subject: string; text: string; html: string; traded: number }> {
  // The report window starts at the previous day's report. Today's own claim row is written before this runs, so it must be excluded
  // (otherwise the window is empty and the report claims nothing was read). First report: the last 24 hours.
  const last = await q<{ t: string | null }>("SELECT max(ran_at) t FROM job_runs WHERE key LIKE 'report:%' AND key <> $1", [`report:${reportDate}`]);
  const dayAgo = new Date(Date.now() - 24 * 3600e3).toISOString();
  const since = last[0]?.t ? new Date(Math.min(new Date(last[0].t).getTime(), Date.now() - 6 * 3600e3)).toISOString() : dayAgo;
  const equity = ctx.equity;
  const lastEq = Number(ctx.account.last_equity || equity);

  const opened = await q<any>("SELECT * FROM trades WHERE status <> 'failed' AND created_at > $1 ORDER BY id", [since]);
  const closed = await q<any>("SELECT * FROM trades WHERE status='closed' AND closed_at > $1 ORDER BY closed_at", [since]);
  const open = await q<any>("SELECT * FROM trades WHERE status IN ('entering','open','exiting') ORDER BY id");
  const completed = await q<any>("SELECT count(*)::int n, coalesce(sum(pnl),0) pnl, count(*) FILTER (WHERE pnl>0)::int w FROM trades WHERE status='closed'");
  const posMap = new Map(ctx.positions.map((p) => [p.symbol, p]));

  const L: string[] = [];
  L.push(`# Anchorline pilot: report for ${fmtDateLong(reportDate)}`);
  L.push(`Portfolio value ${money(equity)} (${pct(((equity / START_EQUITY) - 1) * 100)} since start of pilot, ${pct(((equity / lastEq) - 1) * 100)} since the last close). Cash ${money(Number(ctx.account.cash))}.`);
  L.push(`Completed trades so far: ${completed[0].n} (target: at least 20 by the end of the pilot), ${completed[0].w} profitable, realised P&L ${money(Number(completed[0].pnl))}.`);
  L.push(`Paper account only. Market opens about 8:00 pm IST today.`);

  L.push("", "## What the system did since the last report");
  if (!opened.length && !closed.length) {
    L.push("Nothing was bought or sold.");
    const rej = await q<any>("SELECT reason, count(*)::int n FROM decisions WHERE outcome='rejected' AND ts > $1 GROUP BY reason ORDER BY n DESC LIMIT 6", [since]);
    const nn = await q<any>("SELECT count(*)::int n FROM news_items WHERE fetched_at > $1", [since]);
    const sg = await q<any>("SELECT count(*)::int n, count(*) FILTER (WHERE direction='bullish')::int b FROM signals WHERE created_at > $1", [since]);
    L.push(`Why: ${nn[0].n} news items and filings were read, ${sg[0].n} produced a directional signal (${sg[0].b} bullish), and none met the bar for a trade.`);
    for (const r of rej) L.push(` - ${r.n}x ${r.reason}`);
    L.push("A trade without a good reason is worse than no trade, so the system stayed out.");
  }
  for (const t of opened) {
    L.push(`BOUGHT ${t.qty ?? "?"} ${t.ticker}${t.entry_price ? ` @ ${money(t.entry_price)}` : ""} (${t.status})`);
    L.push(`   Why: ${t.reason}`);
    if (t.stop_price) L.push(`   Protection: stop ${money(t.stop_price)} (-${t.stop_pct}%), target ${money(t.target_price)} (+${t.target_pct}%)${t.atr_pct ? `, daily volatility ${Number(t.atr_pct).toFixed(1)}%` : ""}; ${t.bracket ? "orders placed at the broker" : "watched by the system"}`);
    L.push(`   News: ${t.headline}`);
    L.push(`   Source: ${t.source_url}   [source trust at entry ${(t.trust_at_entry * 100).toFixed(0)}%, signal confidence ${(t.confidence * 100).toFixed(0)}%]`);
  }
  for (const t of closed) {
    L.push(`SOLD ${t.qty} ${t.ticker} @ ${money(t.exit_price)}: ${pct(t.ret_pct)} (${money(t.pnl)}). Exit reason: ${t.exit_reason}`);
  }

  L.push("", "## Open positions");
  if (!open.length) L.push("None.");
  for (const t of open) {
    const p = posMap.get(t.ticker);
    const ret = p && t.entry_price ? (Number(p.current_price) / t.entry_price - 1) * 100 : null;
    L.push(`${t.ticker} x${t.qty}: bought ${t.entry_price ? money(t.entry_price) : "(pending)"}, now ${p ? money(Number(p.current_price)) : "-"} (${pct(ret)}), ${p ? ((Number(p.market_value) / equity) * 100).toFixed(1) : "-"}% of portfolio. Must be sold within ${3} trading days of entry.`);
  }

  L.push("", "## Looking ahead to today's session");
  const pend = await q<any>(
    `SELECT s.ticker, s.confidence, s.materiality, s.rationale, n.headline FROM signals s JOIN news_items n ON n.id=s.news_id
     WHERE s.status='new' AND s.direction='bullish' AND n.published_at > now() - interval '18 hours' ORDER BY s.confidence DESC LIMIT 5`);
  if (!pend.length) L.push("No qualifying bullish news is queued right now. The system keeps scanning during the session and only trades if something solid appears.");
  for (const s of pend) L.push(`Watching ${s.ticker} (confidence ${(s.confidence * 100).toFixed(0)}%, materiality ${s.materiality}/10): ${s.headline}`);

  const mails = await q<any>("SELECT ts, from_addr, subject, classification, action_taken FROM emails WHERE direction='in' AND ts > $1 ORDER BY ts", [since]);
  if (mails.length) {
    L.push("", "## Emails received");
    for (const m of mails) L.push(`${fmtIST(m.ts)} from ${m.from_addr}: "${m.subject}" -> ${m.classification}: ${m.action_taken ?? "-"}`);
  }

  L.push("", "## Rules currently in force", ...describeConfig(ctx.cfg).map((x) => ` - ${x}`));

  const src = await q<any>("SELECT key, alpha, beta, n, wins, losses FROM sources ORDER BY n DESC, key LIMIT 6");
  if (src.length) {
    L.push("", "## Source trust (learned from closed trades)");
    for (const s of src) L.push(` - ${s.key}: trust ${((s.alpha / (s.alpha + s.beta)) * 100).toFixed(0)}% (${s.wins} wins / ${s.losses} losses over ${s.n} closed trades)`);
  }

  const cost = await q<any>("SELECT coalesce(sum(cost_usd) FILTER (WHERE ts > now() - interval '24 hours'),0) d, coalesce(sum(cost_usd),0) t FROM llm_calls");
  L.push("", `System running cost: about ${money(Number(cost[0].d), 4)} in the last 24 hours (${money(Number(cost[0].t), 4)} in total). Dashboard has the full detail.`);
  L.push("This is a paper-trading exercise, not investment advice.");

  const traded = opened.length + closed.length;
  const subject = `Anchorline pilot report, ${fmtDateLong(reportDate)}: ${traded ? `${opened.length} bought, ${closed.length} sold` : "no trades"}`;
  const text = L.map((l) => l.replace(/^#+ /, "")).join("\n");
  return { subject, text, html: toHtml(L), traded };
}

export async function sendDailyReport(ctx: Ctx, reportDate: string): Promise<string> {
  const r = await buildReport(ctx, reportDate);
  await sendEmail({ subject: r.subject, text: r.text, html: r.html });
  return r.subject;
}
