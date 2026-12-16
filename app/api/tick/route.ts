import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runTick } from "@/lib/tick";
import { log } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorised(req: NextRequest) {
  const s = process.env.CRON_SECRET;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${s ?? ""}`);
  return !!s && got.length === want.length && timingSafeEqual(got, want);
}

// A low-privilege token for a free external pinger (it can only run a normal tick, never a forced job).
function pingAuthorised(req: NextRequest) {
  const s = process.env.PING_TOKEN;
  const t = req.nextUrl.searchParams.get("t") ?? "";
  const got = Buffer.from(t);
  const want = Buffer.from(s ?? "");
  return !!s && s.length >= 16 && got.length === want.length && timingSafeEqual(got, want);
}

async function handle(req: NextRequest) {
  const full = authorised(req);
  const ping = !full && pingAuthorised(req);
  if (!full && !ping) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const force = ping ? [] : (req.nextUrl.searchParams.get("force") || "").split(",").filter(Boolean);
  // Record who called, so the real cadence of each trigger can be measured.
  if (!force.length) {
    const ua = (req.headers.get("user-agent") || "").toLowerCase();
    const label = (req.headers.get("x-trigger") || "").replace(/[^a-z0-9-]/gi, "").slice(0, 20);
    const via = ua.includes("vercel-cron") ? "vercel-cron" : label || (ping ? "external-pinger" : "other");
    await log("info", `tick via ${via}`).catch(() => {});
  }
  return NextResponse.json(await runTick(force));
}
export const GET = handle;
export const POST = handle;
