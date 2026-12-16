import { NextRequest, NextResponse } from "next/server";
import * as A from "@/lib/alpaca";
import { ensureSchema, q } from "@/lib/db";
import { gemini } from "@/lib/llm";
import { getConfig } from "@/lib/config";
import { sendEmail, reportTo } from "@/lib/email";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Diagnostics for setup. Returns pass/fail and non-secret facts only.
export async function GET(req: NextRequest) {
  const s = process.env.CRON_SECRET;
  if (!s || req.headers.get("authorization") !== `Bearer ${s}`) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  // ?report_html=1 renders today's report from live data without sending it.
  if (req.nextUrl.searchParams.get("report_html") === "1") {
    const { buildReport } = await import("@/lib/report");
    const { etParts } = await import("@/lib/time");
    await ensureSchema();
    const et = etParts();
    const [{ config: cfg }, account, clock, positions] = await Promise.all([getConfig(), A.getAccount(), A.getClock(), A.getPositions()]);
    const r = await buildReport({ cfg, clock, account, positions, etDate: et.date, etMin: et.minutes, equity: Number(account.equity) }, et.date);
    return new NextResponse(r.html, { headers: { "content-type": "text/html; charset=utf-8" } });
  }
  const out: Record<string, unknown> = {};
  const step = async (name: string, fn: () => Promise<unknown>) => { try { out[name] = await fn(); } catch (e: any) { out[name] = `FAIL: ${e.message}`.slice(0, 300); } };
  const env = ["DATABASE_URL", "ALPACA_KEY_ID", "ALPACA_SECRET_KEY", "ALPACA_BASE_URL", "GEMINI_API_KEY", "RESEND_API_KEY", "MAIL_FROM", "REPORT_TO", "CRON_SECRET"];
  out.env = Object.fromEntries(env.map((k) => [k, !!process.env[k]]));
  out.addresses = { MAIL_FROM: process.env.MAIL_FROM, REPORT_TO: process.env.REPORT_TO, ALLOWED_SENDERS: process.env.ALLOWED_SENDERS ?? "(defaults to REPORT_TO)", INBOUND_ADDRESS: process.env.INBOUND_ADDRESS };
  await step("db", async () => { await ensureSchema(); const r = await q("SELECT count(*)::int n FROM families"); return `ok, families=${r[0].n}`; });
  await step("config", async () => { const c = await getConfig(); return `ok, version ${c.id}`; });
  await step("alpaca", async () => {
    const a = await A.getAccount(); const c = await A.getClock();
    return { status: a.status, equity: a.equity, cash: a.cash, blocked: a.trading_blocked, market_open: c.is_open, next_open: c.next_open };
  });
  await step("alpaca_news", async () => { const n = await A.getNews(new Date(Date.now() - 24 * 3600e3).toISOString()); return `ok, ${n.length} items, sample url: ${n[0]?.url ?? "none"}`; });
  await step("alpaca_data", async () => { const sn = await A.getSnapshots(["AAPL"]); return sn.AAPL?.latestTrade ? "ok" : "no trade data"; });
  await step("gemini", async () => {
    const r = await gemini<{ ok: boolean }>("health", "Reply with JSON only.", "Return {\"ok\": true}", { type: "OBJECT", properties: { ok: { type: "BOOLEAN" } }, required: ["ok"] });
    const used = await q<any>("SELECT model FROM llm_calls ORDER BY id DESC LIMIT 1");
    return `ok (model ${used[0]?.model}) -> ${JSON.stringify(r)}`;
  });
  // ?verify=1 asks Resend to re-check the sending domain's DNS records now.
  if (req.nextUrl.searchParams.get("verify") === "1") {
    await step("verify_domain", async () => {
      const H = { Authorization: `Bearer ${process.env.RESEND_API_KEY}` };
      const list: any = await (await fetch("https://api.resend.com/domains", { headers: H })).json();
      const dom = (list.data ?? []).find((d: any) => d.name === "ai.sandeepnakshatram.in");
      if (!dom) return "domain not found";
      const r = await fetch(`https://api.resend.com/domains/${dom.id}/verify`, { method: "POST", headers: H });
      return `verify ${r.status}`;
    });
  }
  await step("resend_domains", async () => {
    const r = await fetch("https://api.resend.com/domains", { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` } });
    const j = await r.json();
    if (!r.ok) return `HTTP ${r.status}`;
    const out: string[] = [];
    for (const d of j.data ?? []) {
      const full: any = await (await fetch(`https://api.resend.com/domains/${d.id}`, { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` } })).json().catch(() => ({}));
      out.push(`${d.name}:${d.status} capabilities=${JSON.stringify(full.capabilities ?? d.capabilities ?? null)}`);
      for (const rec of full.records ?? []) out.push(`   ${rec.record ?? ""} ${rec.type} ${rec.name} -> ${String(rec.value).slice(0, 60)} [${rec.status}]`);
    }
    return out;
  });
  await step("resend_inbound_list", async () => {
    const r = await fetch("https://api.resend.com/emails/receiving?limit=1", { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` } });
    return `HTTP ${r.status}`;
  });
  // What Resend itself says happened to the most recent outgoing messages (delivered, bounced, suppressed ...).
  await step("recent_sends", async () => {
    const r = await fetch("https://api.resend.com/emails?limit=8", { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` } });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) return `HTTP ${r.status} ${JSON.stringify(j).slice(0, 160)}`;
    return (j.data ?? []).map((m: any) => `${String(m.created_at).slice(0, 19)} to=${JSON.stringify(m.to)} event=${m.last_event} subject="${String(m.subject).slice(0, 50)}"`);
  });
  // Mail that reached the system's inbox, and whether it was picked up.
  await step("recent_inbound", async () => {
    const r = await fetch("https://api.resend.com/emails/receiving?limit=12", { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` } });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) return `HTTP ${r.status}`;
    const known = await q<any>("SELECT provider_id FROM emails WHERE direction='in'");
    const seen = new Set(known.map((k: any) => k.provider_id));
    return (j.data?.data ?? j.data ?? []).map((m: any) => `${String(m.created_at).slice(0, 19)} from=${JSON.stringify(m.from)} to=${JSON.stringify(m.to)} subject="${String(m.subject).slice(0, 50)}" stored=${seen.has(m.id)}`);
  });
  // ?inbound_test=1 sends a message from the system to its own inbound address, to prove mail is received (it is logged and ignored: the sender is not the authorised one).
  if (req.nextUrl.searchParams.get("inbound_test") === "1") {
    await step("inbound_test", async () => {
      const { inboundAddress } = await import("@/lib/email");
      const want = (req.nextUrl.searchParams.get("to") || "").trim().toLowerCase();
      // Only the system's own two addresses may be targeted.
      const to = /@(ai\.sandeepnakshatram\.in|elkegza\.resend\.app)$/.test(want) ? want : inboundAddress();
      if (!to) return "no inbound address to test";
      const id = await sendEmail({ to, subject: "Inbound self-test " + new Date().toISOString().slice(11, 19), text: "Self-test from the Anchorline system. No action needed.", html: "<p>Self-test from the Anchorline system. No action needed.</p>" });
      return `sent to ${to} id=${id}`;
    });
  }
  // ?auth_inspect=1 shows what Resend tells us about who really sent the latest received mails (no bodies).
  if (req.nextUrl.searchParams.get("auth_inspect") === "1") {
    await step("auth_inspect", async () => {
      const { senderVerified } = await import("@/lib/email");
      const H = { Authorization: `Bearer ${process.env.RESEND_API_KEY}` };
      const j = await (await fetch("https://api.resend.com/emails/receiving?limit=6", { headers: H, cache: "no-store" })).json();
      const rows: string[] = [];
      for (const m of (j.data?.data ?? j.data ?? []).slice(0, 6)) {
        const full = await (await fetch(`https://api.resend.com/emails/receiving/${m.id}`, { headers: H, cache: "no-store" })).json();
        const h = full?.headers;
        const names = Array.isArray(h) ? h.map((x: any) => x?.name ?? x?.key) : h && typeof h === "object" ? Object.keys(h) : [];
        rows.push(`${String(m.created_at).slice(0, 19)} from=${JSON.stringify(m.from)} verdict=${senderVerified(full, String(m.from ?? "").replace(/^.*</, "").replace(/>.*$/, "").toLowerCase())} headers=${names.length} auth-results=${names.some((n: string) => /^authentication-results$/i.test(n))} dkim-sig=${names.some((n: string) => /^dkim-signature$/i.test(n))}`);
      }
      return rows;
    });
  }
  // ?webhook=register creates the Resend "email received" webhook once and returns its signing secret (used by the setup script only).
  if (req.nextUrl.searchParams.get("webhook") === "register") {
    await step("webhook", async () => {
      const H = { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" };
      const endpoint = `${req.nextUrl.origin}/api/webhooks/resend`;
      const list = await (await fetch("https://api.resend.com/webhooks", { headers: H, cache: "no-store" })).json();
      if (req.nextUrl.searchParams.get("list") === "1") return (list.data?.data ?? list.data ?? []).map((w: any) => ({ id: w.id, endpoint: w.endpoint, events: w.events, status: w.status, created_at: w.created_at }));
      const have = (list.data?.data ?? list.data ?? []).filter((w: any) => w.endpoint === endpoint);
      if (have.length && req.nextUrl.searchParams.get("replace") !== "1") return { existing: have.map((w: any) => ({ id: w.id, events: w.events, status: w.status })) };
      for (const w of have) await fetch(`https://api.resend.com/webhooks/${w.id}`, { method: "DELETE", headers: H });
      const res = await fetch("https://api.resend.com/webhooks", { method: "POST", headers: H, body: JSON.stringify({ endpoint, events: ["email.received"] }) });
      const body = await res.text();
      if (!res.ok) throw new Error(`create ${res.status}: ${body.slice(0, 200)}`);
      return JSON.parse(body);
    });
  }
  // ?check_link=<url> runs the same link check the trade gate uses, from the server's own network.
  if (req.nextUrl.searchParams.get("check_link")) {
    await step("check_link", async () => { const { checkUrl } = await import("@/lib/news"); return await checkUrl(String(req.nextUrl.searchParams.get("check_link"))); });
  }
  // ?classify_test=<email text> dry-runs the email pipeline (no change, no mail sent). Used for testing only.
  if (req.nextUrl.searchParams.get("classify_test")) {
    await step("classify_test", async () => { const { dryRunEmail } = await import("@/lib/email"); const t = String(req.nextUrl.searchParams.get("classify_test")); return await dryRunEmail(req.nextUrl.searchParams.get("subject") || "Update", t); });
  }
  // ?select=SYM[&pub=ISO] shows the selection checks for a stock: event weight, liquidity, market backdrop and the move since a news time.
  if (req.nextUrl.searchParams.get("select")) {
    await step("select", async () => {
      const sym = String(req.nextUrl.searchParams.get("select")).toUpperCase().replace(/[^A-Z.]/g, "").slice(0, 6);
      const { getTA } = await import("@/lib/ta");
      const sel = await import("@/lib/select");
      const { etParts } = await import("@/lib/time");
      const { sectorOf } = await import("@/lib/universe");
      const et = etParts();
      const [ta, snaps, bd] = await Promise.all([getTA(sym, et.date), A.getSnapshots([sym]), sel.getBackdrop(et.date, et.minutes)]);
      const sn = snaps[sym];
      const pub = req.nextUrl.searchParams.get("pub");
      const head = req.nextUrl.searchParams.get("headline") || "";
      const px = sn?.latestTrade?.p;
      const rx = pub && px ? await sel.reactionSinceNews(sym, pub, px, sn?.prevDailyBar?.c) : null;
      const prior = sel.eventPrior(req.nextUrl.searchParams.get("event"), head);
      return {
        sym, sector: sectorOf(sym), price: px, atrPct: ta?.atrPct, dollarVol20_M: ta?.dollarVol20 != null ? +(ta.dollarVol20 / 1e6).toFixed(2) : null,
        avgVol20: ta?.avgVol20, volToday: sn?.dailyBar?.v, rvol: sel.rvolOf(sn?.dailyBar?.v, ta?.avgVol20, et.minutes),
        liquidityFloor_M: sel.LIQ_MIN_DOLLARS / 1e6, prior, pricedInCue: sel.pricedInCue(head), reaction: rx, reactionLimit: sel.reactionLimit(ta?.atrPct, sel.pricedInCue(head)),
        backdrop: { level: bd.level, text: bd.text, sector: sel.sectorMult(bd, sectorOf(sym)) },
      };
    });
  }
  // ?reconcile=1 (read-only): our database against the broker. Open positions, protective orders and cash must agree.
  if (req.nextUrl.searchParams.get("reconcile") === "1") {
    await step("reconcile", async () => {
      const [positions, orders, acct, rows] = await Promise.all([A.getPositions(), A.getOrders("open", 100), A.getAccount(), q<any>("SELECT id, trade_no, ticker, qty, entry_price, stop_price, target_price, status, entry_order_id, bracket FROM trades WHERE status IN ('open','entering','exiting') ORDER BY id")]);
      const issues: string[] = [];
      const legSummary: Record<string, any> = {};
      const brokerBySym: Record<string, any> = Object.fromEntries(positions.map((p: any) => [p.symbol, p]));
      const dbSyms = new Set(rows.map((r: any) => r.ticker));
      for (const r of rows) {
        const bp = brokerBySym[r.ticker];
        if (!bp) { issues.push(`${r.ticker}: in our database as ${r.status} but no broker position`); continue; }
        if (Number(bp.qty) !== Number(r.qty)) issues.push(`${r.ticker}: database qty ${r.qty} but broker qty ${bp.qty}`);
        // A bracket's stop leg sits in "held" status, so it is not in the plain open-orders list: read the entry order with its legs.
        const parent: any = r.entry_order_id ? await A.getOrderNested(r.entry_order_id).catch(() => null) : null;
        const legs: any[] = parent?.legs ?? [];
        const live = (l: any) => ["new", "held", "accepted", "pending_new", "partially_filled"].includes(l.status);
        const stop = legs.find((l) => /stop/.test(l.type ?? "") && live(l));
        const limit = legs.find((l) => l.type === "limit" && live(l));
        legSummary[r.ticker] = legs.map((l) => ({ type: l.type, status: l.status, stop: l.stop_price ?? null, limit: l.limit_price ?? null, qty: l.qty }));
        if (r.bracket && !stop) issues.push(`${r.ticker}: no live protective stop leg at the broker`);
        if (r.bracket && !limit) issues.push(`${r.ticker}: no live take-profit leg at the broker`);
        if (stop && r.stop_price && Math.abs(Number(stop.stop_price) - Number(r.stop_price)) > 0.011) issues.push(`${r.ticker}: stop at broker ${stop.stop_price} differs from our record ${r.stop_price}`);
      }
      for (const p of positions) if (!dbSyms.has((p as any).symbol)) issues.push(`${(p as any).symbol}: broker position with no open trade in our database`);
      const invested = positions.reduce((a: number, p: any) => a + Number(p.cost_basis), 0);
      const value = positions.reduce((a: number, p: any) => a + Number(p.market_value), 0);
      return {
        ok: issues.length === 0, issues, bracketLegs: legSummary,
        positions: positions.map((p: any) => ({ sym: p.symbol, qty: Number(p.qty), avg: Number(p.avg_entry_price), price: Number(p.current_price), value: Number(p.market_value), pl_pct: +(Number(p.unrealized_plpc) * 100).toFixed(2) })),
        openOrders: orders.map((o: any) => ({ sym: o.symbol, side: o.side, type: o.type, qty: o.qty, stop: o.stop_price ?? null, limit: o.limit_price ?? null, status: o.status })),
        account: { equity: Number(acct.equity), cash: Number(acct.cash), invested: +invested.toFixed(2), positionsValue: +value.toFixed(2), cashPlusPositions: +(Number(acct.cash) + value).toFixed(2), longMarketValue: Number((acct as any).long_market_value), multiplier: (acct as any).multiplier, marginUsed: Number((acct as any).initial_margin) },
      };
    });
  }
  if (req.nextUrl.searchParams.get("email") === "1") {
    await step("send_test_email", async () => { const id = await sendEmail({ subject: "Anchorline pilot: system check", text: "This is a test message from the Anchorline pilot system. Nothing to do.", html: "<p>This is a test message from the Anchorline pilot system. Nothing to do.</p>" }); return `sent to ${reportTo()} id=${id}`; });
  }
  return NextResponse.json(out);
}
