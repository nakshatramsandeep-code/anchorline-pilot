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
  if (req.nextUrl.searchParams.get("email") === "1") {
    await step("send_test_email", async () => { const id = await sendEmail({ subject: "Anchorline pilot: system check", text: "This is a test message from the Anchorline pilot system. Nothing to do.", html: "<p>This is a test message from the Anchorline pilot system. Nothing to do.</p>" }); return `sent to ${reportTo()} id=${id}`; });
  }
  return NextResponse.json(out);
}
