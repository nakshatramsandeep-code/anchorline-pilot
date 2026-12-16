import { NextRequest, NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { claim, ensureSchema, log } from "@/lib/db";
import { processInbox } from "@/lib/email";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Resend signs every webhook with Svix: HMAC-SHA256 over "<id>.<timestamp>.<body>" with the base64 part of the whsec_ secret.
function signatureOk(req: NextRequest, raw: string, secret: string): boolean {
  const id = req.headers.get("svix-id"), ts = req.headers.get("svix-timestamp"), sigs = req.headers.get("svix-signature");
  if (!id || !ts || !sigs) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // stale or replayed
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const want = createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest();
  return sigs.split(" ").some((part) => {
    const [ver, b64] = part.split(",");
    if (ver !== "v1" || !b64) return false;
    const got = Buffer.from(b64, "base64");
    return got.length === want.length && timingSafeEqual(got, want);
  });
}

// Resend calls this the moment mail arrives. The payload is NOT trusted: it only wakes us up, and the mail itself
// is always read from Resend's API, so a forged request can never inject instructions.
export async function POST(req: NextRequest) {
  const raw = await req.text();
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  const signed = !!secret;
  if (secret && !signatureOk(req, raw, secret)) return NextResponse.json({ error: "bad signature" }, { status: 401 });
  await ensureSchema();
  // Signed calls come from Resend: allow one read every 3 seconds (a burst of mails is read together anyway).
  // Unsigned calls (no secret configured) are anonymous, so keep the old 30 second limit.
  if (!(await claim("webhook-poll", signed ? 3 : 30))) return NextResponse.json({ ok: true, throttled: true });
  const r = await processInbox();
  if (r.handled) await log("info", `webhook: read ${r.handled} new email(s)`);
  return NextResponse.json({ ok: true, ...r });
}
export async function GET() { return NextResponse.json({ ok: true }); }
