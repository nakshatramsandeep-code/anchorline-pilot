import { NextResponse } from "next/server";
import { ensureSchema } from "@/lib/db";
import { processInbox } from "@/lib/email";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Resend calls this when mail arrives. The payload is NOT trusted: it only wakes us up,
// and the mail itself is always read from Resend's API (so a forged request can't inject instructions).
export async function POST() {
  await ensureSchema();
  const r = await processInbox();
  return NextResponse.json({ ok: true, ...r });
}
export async function GET() { return NextResponse.json({ ok: true }); }
