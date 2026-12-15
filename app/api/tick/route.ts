import { NextRequest, NextResponse } from "next/server";
import { runTick } from "@/lib/tick";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorised(req: NextRequest) {
  const s = process.env.CRON_SECRET;
  return !!s && req.headers.get("authorization") === `Bearer ${s}`;
}

async function handle(req: NextRequest) {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const force = (req.nextUrl.searchParams.get("force") || "").split(",").filter(Boolean);
  return NextResponse.json(await runTick(force));
}
export const GET = handle;
export const POST = handle;
