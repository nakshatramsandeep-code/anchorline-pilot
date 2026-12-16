// Technical read of a stock from daily bars (Alpaca IEX feed): volatility (ATR), trend (moving averages), momentum (RSI).
import { getBars, Bar } from "./bars";

export type TA = { price: number; atr: number; atrPct: number; sma20: number | null; sma50: number | null; rsi: number | null; bars: number; avgVol20: number | null; dollarVol20: number | null };

const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;

export function computeTA(all: Bar[], todayET: string): TA | null {
  // Drop today's unfinished bar so volatility is measured on completed days.
  const bars = all.filter((b) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(b.t)) < todayET);
  if (bars.length < 15) return null;
  const closes = bars.map((b) => b.c);
  const tr: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const pc = bars[i - 1].c;
    tr.push(Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - pc), Math.abs(bars[i].l - pc)));
  }
  const atr = avg(tr.slice(-14));
  const price = closes[closes.length - 1];
  let rsi: number | null = null;
  if (closes.length >= 15) {
    let g = 0, l = 0;
    for (let i = closes.length - 14; i < closes.length; i++) { const d = closes[i] - closes[i - 1]; if (d > 0) g += d; else l -= d; }
    rsi = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return {
    price, atr, atrPct: (atr / price) * 100,
    sma20: closes.length >= 20 ? avg(closes.slice(-20)) : null,
    sma50: closes.length >= 50 ? avg(closes.slice(-50)) : null,
    rsi, bars: bars.length,
    // average IEX volume and dollar volume over the last 20 completed sessions
    avgVol20: bars.length >= 10 ? avg(bars.slice(-20).map((b) => b.v)) : null,
    dollarVol20: bars.length >= 10 ? avg(bars.slice(-20).map((b) => b.v * b.c)) : null,
  };
}

const cache = new Map<string, { at: number; ta: TA | null }>();
export async function getTA(symbol: string, todayET: string): Promise<TA | null> {
  const hit = cache.get(symbol);
  if (hit && Date.now() - hit.at < 30 * 60e3) return hit.ta;
  const start = new Date(Date.now() - 130 * 86400e3).toISOString();
  const ta = computeTA(await getBars(symbol, "1Day", start), todayET);
  cache.set(symbol, { at: Date.now(), ta });
  return ta;
}

// Stop and target distances (percent) from volatility. cfg values are the ceilings (the rules in force can only tighten them).
export function levels(atrPct: number | null, cfg: { stop_loss_pct: number; take_profit_pct: number; atr_stop_mult: number; atr_target_mult: number }) {
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  if (atrPct == null) return { stopPct: cfg.stop_loss_pct, targetPct: +Math.min(cfg.take_profit_pct, Math.max(cfg.stop_loss_pct * 1.4, 1)).toFixed(2) };
  const stopPct = clamp(cfg.atr_stop_mult * atrPct, Math.min(1, cfg.stop_loss_pct), cfg.stop_loss_pct);
  const targetPct = clamp(cfg.atr_target_mult * atrPct, Math.min(stopPct * 1.5, cfg.take_profit_pct), cfg.take_profit_pct);
  return { stopPct: +stopPct.toFixed(2), targetPct: +targetPct.toFixed(2) };
}
