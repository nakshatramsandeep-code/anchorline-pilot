// Reliable sources only: which publishers we accept as a reason to trade, how we check a weaker source against a stronger one,
// and sanity checks on the market data a trade is priced from.
import { q } from "./db";
import { eventClass } from "./learn";
import type { Snapshot } from "./alpaca";
import type { TA } from "./ta";

export type Tier = 0 | 1 | 2 | 3;
export const TIER_LABEL: Record<Tier, string> = {
  1: "Tier 1: primary source (company or regulator)",
  2: "Tier 2: established financial press",
  3: "Tier 3: aggregator or commentary, needs a second report",
  0: "Not on the reliable list: never traded",
};

// Primary sources: the company's own wire release, or a regulator.
const T1 = ["sec.gov", "businesswire.com", "prnewswire.com", "globenewswire.com", "newswire.ca", "accesswire.com", "federalreserve.gov", "fda.gov"];
// Established financial journalism with editorial standards.
const T2 = [
  "reuters.com", "bloomberg.com", "wsj.com", "ft.com", "cnbc.com", "apnews.com", "marketwatch.com", "barrons.com", "benzinga.com",
  "investors.com", "yahoo.com", "nytimes.com", "fortune.com", "businessinsider.com", "morningstar.com", "streetinsider.com", "nasdaq.com",
  "thestreet.com", "techcrunch.com", "theverge.com", "arstechnica.com", "axios.com", "cnn.com", "bbc.com",
];
// Aggregators, reposts, opinion and contributor sites: fine as a pointer, not as proof.
const T3 = [
  "fiscal.ai", "marketscreener.com", "moomoo.com", "tipranks.com", "seekingalpha.com", "fool.com", "zacks.com", "investing.com", "stocktitan.net",
  "techmeme.com", "pymnts.com", "einnews.com", "investegate.co.uk", "stocktwits.com", "finviz.com", "gurufocus.com", "simplywall.st", "insidermonkey.com",
];

export const hostOf = (url: string | null | undefined): string => {
  try { return new URL(String(url)).hostname.replace(/^(www|m|amp|finance|markets)\./, "").toLowerCase(); } catch { return ""; }
};
const inList = (host: string, list: string[]) => !!host && list.some((d) => host === d || host.endsWith("." + d));

// The tier comes from where the link really points, never from the label an item carries, so a mislabelled item cannot borrow trust.
export function tierOf(sourceKey: string | null | undefined, url: string | null | undefined): { tier: Tier; label: string; host: string } {
  const host = hostOf(url);
  let tier: Tier = 0;
  const key = String(sourceKey ?? "");
  if (key === "sec:8-K") tier = host === "sec.gov" || host.endsWith(".sec.gov") ? 1 : 0;
  else if (key === "wire:prnewswire") tier = inList(host, ["prnewswire.com"]) ? 1 : 0;
  else if (key === "fda:press") tier = inList(host, ["fda.gov"]) ? 1 : 0;
  else if (key === "fed:press") tier = inList(host, ["federalreserve.gov"]) ? 1 : 0;
  else if (inList(host, T1)) tier = 1;
  else if (inList(host, T2)) tier = 2;
  else if (inList(host, T3)) tier = 3;
  return { tier, label: TIER_LABEL[tier], host };
}

// ---------- a weaker source needs a stronger one to say the same thing ----------
const STOP = new Set(["with", "from", "that", "this", "their", "after", "about", "into", "will", "have", "has", "been", "over", "than", "more", "says", "said", "inc", "corp", "company", "shares", "stock", "stocks", "announces", "announced", "reports", "report", "news", "year", "quarter", "first", "second", "third", "fourth"]);
const tokens = (s: string) => new Set(String(s).toLowerCase().split(/[^a-z0-9$.%]+/).filter((w) => w.length >= 4 && !STOP.has(w)));
export function sameEvent(a: string, b: string): boolean {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return false;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return shared >= 2 && shared / Math.min(A.size, B.size) >= 0.3;
}

export async function corroborated(s: { news_id: string; ticker: string; headline: string; published_at: string | Date }): Promise<{ ok: boolean; by?: string }> {
  const at = new Date(s.published_at).toISOString();
  const rows = await q<any>(
    `SELECT headline, source_key, url FROM news_items
     WHERE $1 = ANY(tickers) AND id <> $2 AND kind = 'news' AND published_at BETWEEN $3::timestamptz - interval '24 hours' AND $3::timestamptz + interval '24 hours' LIMIT 60`,
    [s.ticker, s.news_id, at],
  );
  for (const r of rows) {
    const t = tierOf(r.source_key, r.url);
    if (t.tier === 0 || t.tier === 3) continue;
    // A regulatory filing for the same company within a day backs up a material event; otherwise the two reports must describe the same thing.
    if (r.source_key === "sec:8-K" || sameEvent(s.headline, r.headline)) return { ok: true, by: t.host || r.source_key };
  }
  return { ok: false };
}

// Links of more reliable outlets that reported the same event. Used when the original link will not open for a script:
// the trade then cites the outlet that does open, so a reviewer following the link always lands on a real article.
// An SEC 8-K can only stand in for a company-originated event, and only if the filing's own item numbers fit that event.
// It can never stand in for an analyst call, a price target, a product story or anything the company did not itself disclose.
const FILING_ITEMS: Record<string, string[]> = {
  earnings: ["2.02"],
  guidance: ["2.02", "7.01", "8.01"],
  "M&A": ["1.01", "2.01", "7.01", "8.01"],
  "buyback / dividend": ["7.01", "8.01"],
  leadership: ["5.02"],
  "contract / partnership": ["1.01", "7.01", "8.01"],
  "regulatory / clinical": ["7.01", "8.01"],
};
export function filingFits(cls: string, filingHeadline: string): boolean {
  const items = FILING_ITEMS[cls];
  if (!items) return false;
  return items.some((i) => new RegExp(`(^|[^0-9.])${i.replace(".", "\\.")}:`).test(filingHeadline));
}
export async function backupLinks(s: { news_id: string; ticker: string; headline: string; published_at: string | Date; event_type?: string | null }): Promise<{ url: string; source_key: string; host: string }[]> {
  const cls = eventClass(`${s.event_type ?? ""} ${s.headline}`);
  const at = new Date(s.published_at).toISOString();
  const rows = await q<any>(
    `SELECT headline, source_key, url FROM news_items
     WHERE $1 = ANY(tickers) AND id <> $2 AND kind = 'news' AND url IS NOT NULL AND published_at BETWEEN $3::timestamptz - interval '24 hours' AND $3::timestamptz + interval '24 hours' ORDER BY published_at DESC LIMIT 60`,
    [s.ticker, s.news_id, at],
  );
  const out: { url: string; source_key: string; host: string }[] = [];
  for (const r of rows) {
    const t = tierOf(r.source_key, r.url);
    if (t.tier === 0 || t.tier === 3) continue;
    const ok = r.source_key === "sec:8-K" ? filingFits(cls, String(r.headline)) : sameEvent(s.headline, r.headline);
    if (ok) out.push({ url: r.url, source_key: r.source_key, host: t.host || r.source_key });
    if (out.length >= 3) break;
  }
  return out;
}

// ---------- is the price we are about to pay believable? ----------
export function dataProblem(snap: Snapshot | undefined, ta: TA | null): string | null {
  const p = snap?.latestTrade?.p;
  if (!p || !(p > 0)) return "no usable last price";
  const t = snap?.latestTrade?.t;
  if (t) {
    const age = Date.now() - new Date(t).getTime();
    if (Number.isFinite(age) && age > 15 * 60e3) return `the last trade is ${Math.round(age / 60e3)} minutes old`;
  }
  const bid = snap?.latestQuote?.bp, ask = snap?.latestQuote?.ap;
  if (bid && ask) {
    if (bid > ask) return "the quote is crossed (bid above ask)";
    const mid = (bid + ask) / 2;
    if (Math.abs(p / mid - 1) > 0.02) return `the last trade $${p.toFixed(2)} is ${(Math.abs(p / mid - 1) * 100).toFixed(1)}% away from the quote midpoint $${mid.toFixed(2)}`;
  }
  const prev = snap?.prevDailyBar?.c;
  if (prev && Math.abs(p / prev - 1) > 0.25) return `a ${(Math.abs(p / prev - 1) * 100).toFixed(0)}% move from the previous close looks like bad data`;
  if (ta && Math.abs(p / ta.price - 1) > 0.35) return "the live price and the price history disagree (possible split or bad bars)";
  return null;
}
