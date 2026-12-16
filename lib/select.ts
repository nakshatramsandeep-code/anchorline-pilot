// Stock-selection checks that sit on top of the news signal:
//  1. what KIND of event it is (some events move prices far more than others),
//  2. whether the market has ALREADY reacted to it (the news is "priced in"),
//  3. whether the stock trades enough to buy and sell safely,
//  4. what the wider market and the stock's sector are doing today.
// Everything here only ever makes the system MORE careful (reject, rank lower, or size down); the hard rules are enforced elsewhere.
import * as A from "./alpaca";
import { getBars, getBarsMulti, Bar } from "./bars";
import { eventClass } from "./learn";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const avg = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

// ---------- 1. event type ----------
// w = ranking weight (1 = neutral), size = position-size factor. Strong, hard-to-fade catalysts rank higher; analyst opinions, which are
// usually already in the price within minutes, rank lower. Our own closed trades then adjust sizing further (learn.ts).
const PRIOR: Record<string, { w: number; size: number }> = {
  "M&A": { w: 1.25, size: 1.05 },
  "regulatory / clinical": { w: 1.2, size: 1.05 },
  guidance: { w: 1.2, size: 1.05 },
  earnings: { w: 1.1, size: 1.0 },
  "contract / partnership": { w: 1.05, size: 1.0 },
  "buyback / dividend": { w: 1.0, size: 1.0 },
  product: { w: 0.95, size: 0.95 },
  filing: { w: 0.95, size: 0.95 },
  legal: { w: 0.9, size: 0.9 },
  leadership: { w: 0.9, size: 0.9 },
  "analyst action": { w: 0.75, size: 0.85 },
  other: { w: 0.85, size: 0.9 },
};
export const ANALYST_MIN_CONF = 0.7; // an analyst call must be a clearer signal than other news to be traded

export type Prior = { cls: string; w: number; size: number };
export function eventPrior(eventType: string | null | undefined, headline: string | null | undefined): Prior {
  const cls = eventClass(`${eventType ?? ""} ${headline ?? ""}`);
  const p = PRIOR[cls] ?? PRIOR.other;
  return { cls, w: p.w, size: p.size };
}

// ---------- 2. already priced in ----------
// A headline that itself reports the share-price reaction ("shares up pre-bell", "stock jumps") means the market moved first.
const CUE = new RegExp(
  [
    String.raw`\b(shares|stock|stocks|share price)\b[^.]{0,30}\b(up|jump\w*|surg\w*|soar\w*|ris\w+|rose|rall\w+|climb\w*|gain\w*|pop\w*|spik\w*|higher)\b`,
    String.raw`\b(pre-?bell|pre-?market|premarket|after-?hours|extended trading|in early trading)\b`,
    String.raw`\b(jump\w*|surg\w*|soar\w*|rall\w+|pop\w*|spik\w*)\b[^.]{0,25}\b(on|after|as)\b`,
  ].join("|"),
  "i",
);
export const pricedInCue = (text: string) => CUE.test(text || "");

// How far the price has moved since the news came out. If the news came before the open (or no bar exists), the previous close is the base.
export async function reactionSinceNews(symbol: string, publishedAt: string | Date, price: number, prevClose?: number): Promise<{ pct: number; basis: string } | null> {
  const pub = new Date(publishedAt).getTime();
  if (!Number.isFinite(pub) || !(price > 0)) return null;
  let base: number | null = null, basis = "";
  try {
    const bars = await getBars(symbol, "5Min", new Date(pub - 5 * 60e3).toISOString());
    const after = bars.find((b) => new Date(b.t).getTime() >= pub - 2 * 60e3);
    if (after && new Date(after.t).getTime() - pub < 20 * 60e3) { base = after.o; basis = "the price when the news came out"; }
  } catch { /* fall through to the previous close */ }
  if (base == null && prevClose && prevClose > 0) { base = prevClose; basis = "the previous close"; }
  if (!base) return null;
  return { pct: (price / base - 1) * 100, basis };
}
// The most a stock may already have risen since the news before we call it "priced in": about 0.8 of its normal daily range, kept between 1.5% and 4%.
export const reactionLimit = (atrPct: number | null | undefined, cue: boolean) => {
  const lim = clamp(0.8 * (atrPct ?? 2.5), 1.5, 4);
  return cue ? Math.min(lim, 1.0) : lim;
};

// ---------- 3. liquidity ----------
// Volumes from Alpaca's free feed are IEX-only (about 2-3% of all US volume), so the floor is set on that scale: $2M a day on IEX is
// roughly $80M+ a day across all venues. Override with MIN_DOLLAR_VOLUME if the feed changes.
export const LIQ_MIN_DOLLARS = Number(process.env.MIN_DOLLAR_VOLUME || 2_000_000);
// Volume so far today against the usual full day, adjusted for how much of the session has passed. null when it cannot be told.
export function rvolOf(volToday: number | undefined, avgVol20: number | null | undefined, etMin: number): number | null {
  if (!volToday || !avgVol20 || avgVol20 <= 0) return null;
  const frac = clamp((etMin - 570) / 390, 0.06, 1);
  return volToday / (avgVol20 * frac);
}
export const rvolMult = (r: number | null) => (r == null ? 1 : r >= 2 ? 1.1 : r >= 1.2 ? 1.05 : r < 0.5 ? 0.9 : 1);
export const rvolLabel = (r: number | null) => (r == null ? "unknown" : r >= 2 ? "heavy (2x+)" : r >= 1.2 ? "above normal" : r >= 0.5 ? "normal" : "light (<0.5x)");

// ---------- 4. market backdrop ----------
const SECTOR_ETF: Record<string, string> = {
  Technology: "XLK", Communication: "XLC", "Consumer Discretionary": "XLY", "Consumer Staples": "XLP", Financials: "XLF",
  Healthcare: "XLV", Energy: "XLE", Industrials: "XLI", Materials: "XLB", "Real Estate": "XLRE", Utilities: "XLU",
};
export type Backdrop = {
  level: "strong" | "neutral" | "weak" | "risk-off" | "unknown";
  sizeMult: number; minConfBump: number;
  spyToday: number | null; spy5d: number | null; spyVs50: number | null;
  sectors: Record<string, { etf: string; today: number | null; d5: number | null }>;
  text: string;
};
let bdCache: { at: number; key: string; v: Backdrop } | null = null;

const etDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(iso));
const pctStr = (n: number | null, d = 1) => (n == null ? "n/a" : `${n >= 0 ? "+" : ""}${n.toFixed(d)}%`);

export async function getBackdrop(etDate: string, etMin: number): Promise<Backdrop> {
  const key = `${etDate}`;
  if (bdCache && bdCache.key === key && Date.now() - bdCache.at < 4 * 60e3) return bdCache.v;
  const unknown: Backdrop = { level: "unknown", sizeMult: 1, minConfBump: 0, spyToday: null, spy5d: null, spyVs50: null, sectors: {}, text: "market data for the backdrop was not available" };
  try {
    const syms = ["SPY", ...Object.values(SECTOR_ETF)];
    const [snaps, bars] = await Promise.all([A.getSnapshots(syms), getBarsMulti(syms, "1Day", new Date(Date.now() - 90 * 86400e3).toISOString())]);
    const stats = (sym: string) => {
      const sn = snaps[sym];
      const done: Bar[] = (bars[sym] ?? []).filter((b) => etDay(b.t) < etDate);
      const prev = sn?.prevDailyBar?.c ?? done[done.length - 1]?.c;
      const px = sn?.latestTrade?.p;
      const today = px && prev ? (px / prev - 1) * 100 : null;
      const c5 = done.length >= 6 ? done[done.length - 6].c : null;
      const d5 = prev && c5 ? (prev / c5 - 1) * 100 : null;
      const sma50 = done.length >= 50 ? avg(done.slice(-50).map((b) => b.c)) : null;
      const vs50 = prev && sma50 ? (prev / sma50 - 1) * 100 : null;
      return { today, d5, vs50 };
    };
    const spy = stats("SPY");
    if (spy.today == null && spy.d5 == null) return unknown;
    const t = spy.today ?? 0, d5 = spy.d5 ?? 0;
    let level: Backdrop["level"] = "neutral", sizeMult = 1, minConfBump = 0;
    if (t <= -1.2 || (t <= -0.6 && d5 <= -2.5)) { level = "risk-off"; sizeMult = 0.5; minConfBump = 0.1; }
    else if (t <= -0.6 || ((spy.vs50 ?? 0) < -2 && d5 < 0)) { level = "weak"; sizeMult = 0.8; minConfBump = 0.05; }
    else if (t >= 0.5 && (spy.vs50 ?? 0) > 0) level = "strong";
    const sectors: Backdrop["sectors"] = {};
    for (const [name, etf] of Object.entries(SECTOR_ETF)) { const s = stats(etf); sectors[name] = { etf, today: s.today, d5: s.d5 }; }
    const v: Backdrop = {
      level, sizeMult, minConfBump, spyToday: spy.today, spy5d: spy.d5, spyVs50: spy.vs50, sectors,
      text: `SPY ${pctStr(spy.today)} today, ${pctStr(spy.d5)} over 5 days, ${pctStr(spy.vs50)} vs its 50-day average: market ${level}${sizeMult < 1 ? `, new positions sized x${sizeMult}` : ""}${minConfBump ? `, confidence bar +${minConfBump}` : ""}`,
    };
    bdCache = { at: Date.now(), key, v };
    return v;
  } catch { return unknown; }
}
// A sector that is selling off today gets smaller positions.
export function sectorMult(b: Backdrop | null | undefined, sector: string): { mult: number; note: string } {
  const s = b?.sectors?.[sector];
  if (!s || s.today == null) return { mult: 1, note: "" };
  let m = 1;
  if (s.today <= -1.0) m *= 0.8; else if (s.today <= -0.6) m *= 0.9;
  if (s.d5 != null && s.d5 <= -4) m *= 0.9;
  return { mult: +m.toFixed(2), note: m < 1 ? `${sector} sector (${s.etf}) ${pctStr(s.today)} today, ${pctStr(s.d5)} over 5 days: sized x${m.toFixed(2)}` : "" };
}
