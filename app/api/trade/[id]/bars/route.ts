import { NextRequest, NextResponse } from "next/server";
import { tradeById } from "@/lib/data";
import { loadTradeBars } from "@/lib/tradechart";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Chart data for one trade: price bars (OHLCV) around the trade plus the trade record. ?format=csv|json
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) return NextResponse.json({ error: "trade not found" }, { status: 404 });
  const t = await tradeById(Number(id));
  if (!t) return NextResponse.json({ error: "trade not found" }, { status: 404 });
  const { bars, tf } = await loadTradeBars(t);
  if (req.nextUrl.searchParams.get("format") === "csv") {
    const head = "time_utc,open,high,low,close,volume_iex\n";
    const rows = bars.map((b) => `${b.t},${b.o},${b.h},${b.l},${b.c},${b.v}`).join("\n");
    return new NextResponse(head + rows + "\n", { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="trade-${t.id}-${t.ticker}-${tf}.csv"` } });
  }
  const { source_key, ...rest } = t;
  return NextResponse.json({
    trade: { ...rest, source_key },
    bar_size: tf, feed: "Alpaca IEX (volume is IEX-venue only)", bars,
  });
}
