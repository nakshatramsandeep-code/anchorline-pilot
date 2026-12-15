import { dataGet } from "./alpaca";

export type Bar = { t: string; o: number; h: number; l: number; c: number; v: number };
type Raw = { t: string; o: number; h: number; l: number; c: number; v: number };

const cache = new Map<string, { at: number; data: any }>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.data as T;
  const data = await fn();
  cache.set(key, { at: Date.now(), data });
  return data;
}

// Historical bars from Alpaca's free IEX feed (volume is IEX-venue volume only).
export async function getBars(symbol: string, timeframe: string, startISO: string, endISO?: string): Promise<Bar[]> {
  return cached(`b:${symbol}:${timeframe}:${startISO}:${endISO ?? ""}`, 60_000, async () => {
    const out: Bar[] = [];
    let token: string | undefined;
    for (let i = 0; i < 4; i++) {
      const r = await dataGet<{ bars: Raw[] | null; next_page_token?: string }>(
        `/v2/stocks/${encodeURIComponent(symbol)}/bars?timeframe=${timeframe}&start=${encodeURIComponent(startISO)}${endISO ? `&end=${encodeURIComponent(endISO)}` : ""}&limit=10000&adjustment=raw&feed=iex&sort=asc${token ? `&page_token=${token}` : ""}`);
      out.push(...(r.bars ?? []));
      token = r.next_page_token;
      if (!token) break;
    }
    return out;
  }).catch(() => [] as Bar[]);
}

export async function getBarsMulti(symbols: string[], timeframe: string, startISO: string): Promise<Record<string, Bar[]>> {
  if (!symbols.length) return {};
  const key = `m:${[...symbols].sort().join(",")}:${timeframe}:${startISO}`;
  return cached(key, 60_000, async () => {
    const out: Record<string, Bar[]> = {};
    let token: string | undefined;
    for (let i = 0; i < 3; i++) {
      const r = await dataGet<{ bars: Record<string, Raw[]> | null; next_page_token?: string }>(
        `/v2/stocks/bars?symbols=${symbols.join(",")}&timeframe=${timeframe}&start=${encodeURIComponent(startISO)}&limit=10000&adjustment=raw&feed=iex&sort=asc${token ? `&page_token=${token}` : ""}`);
      for (const [s, arr] of Object.entries(r.bars ?? {})) (out[s] ??= []).push(...arr);
      token = r.next_page_token;
      if (!token) break;
    }
    return out;
  }).catch(() => ({}) as Record<string, Bar[]>);
}

export function nearestIndex(bars: Bar[], iso: string | Date | null | undefined): number {
  if (!iso || !bars.length) return -1;
  const t = new Date(iso).getTime();
  let best = 0, bd = Infinity;
  for (let i = 0; i < bars.length; i++) { const d = Math.abs(new Date(bars[i].t).getTime() - t); if (d < bd) { bd = d; best = i; } }
  return best;
}

// Choose a bar size that keeps the chart readable for the time span.
export function timeframeFor(startISO: string, endISO?: string): string {
  const span = (new Date(endISO ?? Date.now()).getTime() - new Date(startISO).getTime()) / 86400e3;
  return span <= 3.5 ? "5Min" : span <= 8 ? "15Min" : "1Hour";
}
