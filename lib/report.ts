import { q } from "./db";
import { Ctx } from "./engine";
import { sendEmail } from "./email";
import { tierOf } from "./reliability";
import { fmtDateLong, fmtIST, money, pct } from "./time";

const START_EQUITY = 100000;
const SITE = (process.env.SITE_URL || "https://anchorline-pilot-seven.vercel.app").replace(/\/$/, "");
const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cut = (s: string, n: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };

// ---------- look ----------
const C = { bg: "#f2f3f5", card: "#ffffff", ink: "#16181d", mute: "#6b7280", line: "#e8eaee", dark: "#111214", accent: "#f58a1f", pos: "#12805c", neg: "#c9302c", chip: "#f1f3f6" };
const FONT = "Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const tone = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? C.mute : n >= 0 ? C.pos : C.neg);
const signed = (n: number, d = 2) => `${n >= 0 ? "+" : ""}${n.toFixed(d)}%`;
const chip = (t: string) => `<span style="display:inline-block;background:${C.chip};color:${C.ink};border-radius:999px;padding:3px 10px;font-size:12px;margin:3px 6px 0 0">${esc(t)}</span>`;
const badge = (t: string, bg: string, fg = "#fff") => `<span style="display:inline-block;background:${bg};color:${fg};border-radius:6px;padding:2px 8px;font-size:11px;font-weight:700;letter-spacing:.04em">${esc(t)}</span>`;
const card = (title: string, inner: string, right = "") =>
  `<tr><td style="padding:0 20px 14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.card};border:1px solid ${C.line};border-radius:14px"><tr><td style="padding:16px 18px">` +
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="font-size:11px;letter-spacing:.09em;text-transform:uppercase;color:${C.mute};font-weight:700;padding-bottom:10px">${esc(title)}</td><td align="right" style="font-size:12px;color:${C.mute};padding-bottom:10px">${right}</td></tr></table>${inner}</td></tr></table></td></tr>`;
const stat = (label: string, value: string, sub: string, color = C.ink) =>
  `<td width="25%" valign="top" style="padding:0 4px"><div style="background:${C.card};border:1px solid ${C.line};border-radius:12px;padding:12px 12px"><div style="font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:${C.mute};font-weight:700">${esc(label)}</div><div style="font-size:18px;font-weight:700;color:${color};margin:4px 0 2px;white-space:nowrap">${value}</div><div style="font-size:11px;color:${C.mute}">${sub}</div></div></td>`;
const TIER_NAME: Record<number, string> = { 1: "primary source", 2: "financial press", 3: "aggregator", 0: "unlisted" };

function page(opts: { preheader: string; dateLine: string; stats: string; cards: string[] }) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:${C.bg};font-family:${FONT};color:${C.ink}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(opts.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg}"><tr><td align="center" style="padding:18px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px">
<tr><td style="padding:0 20px 14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.dark};border-radius:16px"><tr>
<td style="padding:18px 20px" width="52"><div style="width:38px;height:38px;line-height:38px;text-align:center;background:#1f2023;border:1px solid #34363a;border-radius:10px;color:#fff;font-weight:800;font-size:18px">A</div></td>
<td style="padding:18px 0"><div style="color:#fff;font-size:17px;font-weight:700">Anchorline Capital</div><div style="color:#9aa0a8;font-size:12px;margin-top:2px">Pilot report · ${esc(opts.dateLine)}</div></td>
<td align="right" style="padding:18px 20px"><span style="border:1px solid ${C.accent};color:${C.accent};border-radius:999px;padding:4px 10px;font-size:11px;font-weight:700">PAPER ACCOUNT</span></td>
</tr></table></td></tr>
<tr><td style="padding:0 16px 14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${opts.stats}</tr></table></td></tr>
${opts.cards.join("\n")}
<tr><td style="padding:4px 24px 24px;text-align:center;font-size:12px;color:${C.mute};line-height:1.6">
<a href="${SITE}/karthik" style="display:inline-block;background:${C.dark};color:#fff;text-decoration:none;border-radius:999px;padding:9px 20px;font-weight:600;font-size:13px">Open the live dashboard</a>
<div style="margin-top:12px">Practice money only. This is a paper-trading exercise, not investment advice.</div></td></tr>
</table></td></tr></table></body></html>`;
}

export async function buildReport(ctx: Ctx, reportDate: string): Promise<{ subject: string; text: string; html: string; traded: number }> {
  // The report window starts at the previous day's report. Today's own claim row is written before this runs, so it must be excluded
  // (otherwise the window is empty and the report claims nothing was read). First report: the last 24 hours.
  const last = await q<{ t: string | null }>("SELECT max(ran_at) t FROM job_runs WHERE key LIKE 'report:%' AND key <> $1", [`report:${reportDate}`]);
  const dayAgo = new Date(Date.now() - 24 * 3600e3).toISOString();
  const since = last[0]?.t ? new Date(Math.min(new Date(last[0].t).getTime(), Date.now() - 6 * 3600e3)).toISOString() : dayAgo;
  const equity = ctx.equity;
  const lastEq = Number(ctx.account.last_equity || equity);
  const cash = Number(ctx.account.cash);

  const opened = await q<any>("SELECT * FROM trades WHERE status <> 'failed' AND created_at > $1 ORDER BY id", [since]);
  const closed = await q<any>("SELECT * FROM trades WHERE status='closed' AND closed_at > $1 ORDER BY closed_at", [since]);
  const open = await q<any>("SELECT * FROM trades WHERE status IN ('entering','open','exiting') ORDER BY id");
  const completed = (await q<any>("SELECT count(*)::int n, coalesce(sum(pnl),0) pnl, count(*) FILTER (WHERE pnl>0)::int w FROM trades WHERE status='closed'"))[0];
  const posMap = new Map(ctx.positions.map((p) => [p.symbol, p]));
  const sinceStart = (equity / START_EQUITY - 1) * 100, sinceClose = (equity / lastEq - 1) * 100;
  const traded = opened.length + closed.length;

  const T: string[] = [];           // plain-text twin of the email
  const cards: string[] = [];

  T.push(`Anchorline pilot report, ${fmtDateLong(reportDate)}`);
  T.push(`Account value ${money(equity)} (${pct(sinceStart)} since the start, ${pct(sinceClose)} since the last close). Cash ${money(cash)}.`);
  T.push(`Completed trades: ${completed.n} (${completed.w} profitable), realised P&L ${money(Number(completed.pnl))}.`, "");

  // ---- what happened ----
  let did = "";
  if (!traded) {
    const rej = await q<any>("SELECT reason, count(*)::int n FROM decisions WHERE outcome='rejected' AND ts > $1 GROUP BY reason ORDER BY n DESC LIMIT 3", [since]);
    const nn = (await q<any>("SELECT count(*)::int n FROM news_items WHERE fetched_at > $1", [since]))[0].n;
    const sg = (await q<any>("SELECT count(*)::int n, count(*) FILTER (WHERE direction='bullish')::int b FROM signals WHERE created_at > $1", [since]))[0];
    did = `<div style="font-size:15px;font-weight:600;margin-bottom:6px">No trades since the last report.</div>
<div style="font-size:13px;color:${C.mute};line-height:1.55">${nn} news items and filings were read, ${sg.n} produced a signal (${sg.b} bullish), and none was strong enough. A trade without a good reason is worse than no trade, so the system stayed out.</div>` +
      (rej.length ? `<div style="margin-top:10px">${rej.map((r: any) => `<div style="font-size:12px;color:${C.ink};padding:5px 0;border-top:1px solid ${C.line}"><b>${r.n}×</b> ${esc(cut(r.reason, 120))}</div>`).join("")}</div>` : "");
    T.push("What happened: no trades.", `${nn} news items read, ${sg.n} signals (${sg.b} bullish), none strong enough.`, ...rej.map((r: any) => ` - ${r.n}x ${cut(r.reason, 120)}`), "");
  } else {
    T.push("What happened:");
    for (const t of opened) {
      const src = tierOf(t.source_key, t.source_url);
      const host = src.host || "source";
      did += `<div style="padding:12px 0;border-top:1px solid ${C.line}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td><span style="font-size:17px;font-weight:800">${esc(t.ticker)}</span> <span style="font-size:13px;color:${C.mute}">${t.qty ?? "?"} shares${t.entry_price ? ` at ${money(t.entry_price)}` : " (order pending)"}</span></td><td align="right">${badge("BOUGHT", C.pos)}</td></tr></table>
<div style="font-size:13px;line-height:1.55;margin:6px 0">${esc(cut(t.reason, 230))}</div>
<div>${t.stop_price ? chip(`Stop ${money(t.stop_price)} (-${t.stop_pct}%)`) + chip(`Target ${money(t.target_price)} (+${t.target_pct}%)`) : ""}${chip(`${t.confidence != null ? Math.round(t.confidence * 100) : "-"}% confidence`)}${chip(TIER_NAME[src.tier])}</div>
<div style="font-size:12px;margin-top:6px"><a href="${esc(t.source_url)}" style="color:#0b5fff;text-decoration:none">${esc(cut(t.headline, 90))}</a> <span style="color:${C.mute}">· ${esc(host)}</span></div></div>`;
      T.push(`BOUGHT ${t.qty ?? "?"} ${t.ticker}${t.entry_price ? ` @ ${money(t.entry_price)}` : ""}: ${cut(t.reason, 230)}`, `   Stop ${t.stop_price ? money(t.stop_price) : "-"}, target ${t.target_price ? money(t.target_price) : "-"}. Source: ${t.source_url}`);
    }
    for (const t of closed) {
      did += `<div style="padding:12px 0;border-top:1px solid ${C.line}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td><span style="font-size:17px;font-weight:800">${esc(t.ticker)}</span> <span style="font-size:13px;color:${C.mute}">${t.qty} shares at ${money(t.exit_price)}</span></td><td align="right">${badge("SOLD", "#374151")}</td></tr></table>
<div style="font-size:15px;font-weight:700;color:${tone(t.pnl)};margin-top:4px">${pct(t.ret_pct)} <span style="font-weight:600">(${money(t.pnl)})</span></div>
<div style="font-size:12px;color:${C.mute};margin-top:3px">${esc(cut(t.exit_reason, 160))}</div></div>`;
      T.push(`SOLD ${t.qty} ${t.ticker} @ ${money(t.exit_price)}: ${pct(t.ret_pct)} (${money(t.pnl)}). ${cut(t.exit_reason, 160)}`);
    }
    T.push("");
  }
  cards.push(card("Since the last report", did.replace(/^<div style="padding:12px 0;border-top:1px solid #e8eaee">/, `<div style="padding:2px 0 12px">`)));

  // ---- open positions ----
  T.push("Open positions:");
  if (!open.length) { cards.push(card("Open positions", `<div style="font-size:13px;color:${C.mute}">Nothing held. The account is all cash.</div>`)); T.push("None.", ""); }
  else {
    const rows = open.map((t: any) => {
      const p = posMap.get(t.ticker);
      const now = p ? Number(p.current_price) : null;
      const ret = now && t.entry_price ? (now / t.entry_price - 1) * 100 : null;
      const share = p ? (Number(p.market_value) / equity) * 100 : null;
      T.push(` - ${t.ticker} x${t.qty}: in ${t.entry_price ? money(t.entry_price) : "pending"}, now ${now ? money(now) : "-"} (${ret == null ? "-" : pct(ret)})`);
      const td = `padding:9px 6px;border-top:1px solid ${C.line};font-size:13px`;
      return `<tr><td style="${td};font-weight:700">${esc(t.ticker)}</td><td style="${td};color:${C.mute}" align="right">${t.qty}</td><td style="${td}" align="right">${t.entry_price ? money(t.entry_price) : "-"}</td><td style="${td}" align="right">${now ? money(now) : "-"}</td><td style="${td};font-weight:700;color:${tone(ret)}" align="right">${ret == null ? "-" : signed(ret)}</td><td style="${td};color:${C.mute}" align="right">${share == null ? "-" : share.toFixed(1) + "%"}</td></tr>`;
    }).join("");
    const th = `padding:0 6px 6px;font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:${C.mute};font-weight:700`;
    cards.push(card("Open positions", `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="${th}">Stock</td><td style="${th}" align="right">Qty</td><td style="${th}" align="right">In</td><td style="${th}" align="right">Now</td><td style="${th}" align="right">Return</td><td style="${th}" align="right">Weight</td></tr>${rows}</table>
<div style="font-size:12px;color:${C.mute};padding-top:8px">Every position is sold within 3 trading days, and everything is closed before the close on 18 Dec.</div>`, `${open.length} open`));
    T.push("");
  }

  // ---- watching ----
  const pend = await q<any>(
    `SELECT s.ticker, s.confidence, s.materiality, n.headline FROM signals s JOIN news_items n ON n.id=s.news_id
     WHERE s.status='new' AND s.direction='bullish' AND n.published_at > now() - interval '18 hours' ORDER BY s.confidence DESC LIMIT 3`);
  if (pend.length) {
    cards.push(card("On the watchlist for today", pend.map((s: any) => `<div style="padding:8px 0;border-top:1px solid ${C.line};font-size:13px"><b>${esc(s.ticker)}</b> <span style="color:${C.mute}">${Math.round(s.confidence * 100)}% confidence · importance ${s.materiality}/10</span><div style="color:${C.mute};font-size:12px;margin-top:2px">${esc(cut(s.headline, 100))}</div></div>`).join("").replace("border-top:1px solid " + C.line + ";", "")));
    T.push("Watching:", ...pend.map((s: any) => ` - ${s.ticker} (${Math.round(s.confidence * 100)}%): ${cut(s.headline, 100)}`), "");
  }

  // ---- changes to the rules and emails (only when there are any) ----
  const rules = await q<any>("SELECT id, created_at, source, note FROM config_versions WHERE created_at > $1 AND (source LIKE 'email:%' OR source = 'auto-learn') ORDER BY id", [since]);
  const mails = await q<any>("SELECT ts, from_addr, subject, classification, action_taken FROM emails WHERE direction='in' AND ts > $1 ORDER BY ts", [since]);
  if (rules.length || mails.length) {
    const inner = mails.map((m: any) => `<div style="padding:7px 0;border-top:1px solid ${C.line};font-size:13px"><b>${esc(cut(m.subject, 70))}</b> <span style="color:${C.mute}">from ${esc(m.from_addr)} · ${esc(m.classification ?? "")}</span><div style="color:${C.mute};font-size:12px">${esc(cut(m.action_taken ?? "-", 160))}</div></div>`).join("") +
      rules.map((r: any) => `<div style="padding:7px 0;border-top:1px solid ${C.line};font-size:13px">${badge(`RULES v${r.id}`, C.accent)} <span style="color:${C.mute}">${r.source === "auto-learn" ? "automatic tuning" : "from Karthik's email"}</span><div style="font-size:12px;color:${C.ink};margin-top:3px">${esc(cut(r.note, 220))}</div></div>`).join("");
    cards.push(card("Changes and instructions", inner.replace("border-top:1px solid " + C.line + ";", "")));
    T.push("Changes and instructions:", ...mails.map((m: any) => ` - email "${cut(m.subject, 70)}" from ${m.from_addr}: ${m.classification}, ${cut(m.action_taken ?? "-", 120)}`), ...rules.map((r: any) => ` - rules v${r.id} (${r.source}): ${cut(r.note, 200)}`), "");
  }

  // ---- rules in one line ----
  const c = ctx.cfg;
  const ruleChips = [`Max ${c.max_position_pct}% in one stock`, `Sold within ${c.max_hold_days} trading days`, `Stop up to -${c.stop_loss_pct}%, target up to +${c.take_profit_pct}%`, c.trading_paused ? "New buys PAUSED" : "New buys active", "Paper account only"];
  cards.push(card("Rules in force", `<div>${ruleChips.map((x) => chip(x)).join("")}</div>`));
  T.push(`Rules: ${ruleChips.join(" | ")}`);

  const cost = (await q<any>("SELECT coalesce(sum(cost_usd) FILTER (WHERE ts > now() - interval '24 hours'),0) d FROM llm_calls"))[0];
  T.push(`System running cost: about ${money(Number(cost.d), 4)} in the last 24 hours. Dashboard: ${SITE}/karthik`);

  const stats =
    stat("Account value", money(equity), `${signed(sinceClose)} since last close`, C.ink) +
    stat("Since the start", signed(sinceStart), money(equity - START_EQUITY), tone(sinceStart)) +
    stat("Cash", money(cash), `${((cash / equity) * 100).toFixed(0)}% of the account`, C.ink) +
    stat("Completed", String(completed.n), `${completed.w} profitable · ${money(Number(completed.pnl))}`, C.ink);

  const subject = `Anchorline pilot report, ${fmtDateLong(reportDate)}: ${traded ? `${opened.length} bought, ${closed.length} sold` : "no trades"}`;
  const preheader = `Account ${money(equity)} (${signed(sinceStart)} since start) · ${traded ? `${opened.length} bought, ${closed.length} sold` : "no trades"} · ${open.length} open`;
  return { subject, text: T.join("\n"), html: page({ preheader, dateLine: fmtDateLong(reportDate), stats, cards }), traded };
}

export async function sendDailyReport(ctx: Ctx, reportDate: string): Promise<string> {
  const r = await buildReport(ctx, reportDate);
  await sendEmail({ subject: r.subject, text: r.text, html: r.html });
  return r.subject;
}
