import { q, log } from "./db";
import { getNews } from "./alpaca";
import { inUniverse, UNIVERSE } from "./universe";

function mailAddr(): string {
  const f = process.env.MAIL_FROM || "";
  const m = f.match(/<([^>]+)>/);
  return (m ? m[1] : f) || "pilot@example.com";
}
const secUA = () => `Anchorline Capital Pilot ${mailAddr()}`;
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const stripTags = (s: string) => decode(s).replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/[ \t]+/g, " ").replace(/\n\s*/g, "\n").trim();

async function insertNews(n: { id: string; source_key: string; source_name: string; headline: string; summary: string; url: string; tickers: string[]; published_at: string }) {
  // skip the same headline already stored (syndicated duplicates)
  const dup = await q("SELECT 1 FROM news_items WHERE headline = $1 LIMIT 1", [n.headline]);
  if (dup.length) return false;
  const r = await q(
    `INSERT INTO news_items(id, source_key, source_name, headline, summary, url, tickers, published_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING RETURNING id`,
    [n.id, n.source_key, n.source_name, n.headline, n.summary, n.url, n.tickers, n.published_at],
  );
  return r.length > 0;
}

const stats: Record<string, number | string> = {};
async function ingestAlpaca(firstRun: boolean) {
  const start = new Date(Date.now() - 30 * 3600e3).toISOString();
  const items = await getNews(start, firstRun ? 4 : 2, Object.keys(UNIVERSE));
  let added = 0;
  stats.alpaca_fetched = items.length;
  stats.alpaca_with_universe = items.filter((n) => (n.symbols ?? []).some(inUniverse)).length;
  stats.alpaca_sample_symbols = items.slice(0, 6).map((n) => (n.symbols ?? []).join("/")).join(" | ");
  const rows: Parameters<typeof insertNews>[0][] = [];
  const seen = new Set<string>();
  for (const n of items) {
    if (!n.url || !n.headline) continue;
    const all = n.symbols ?? [];
    const tickers = all.filter(inUniverse);
    if (!tickers.length || all.length > 3) continue; // listicles / market roundups are noise
    const src = (n.source || "unknown").toLowerCase();
    const headline = n.headline.trim();
    if (seen.has(headline)) continue;
    seen.add(headline);
    rows.push({
      id: `alpaca:${n.id}`, source_key: `news:${src}`, source_name: n.source || "Alpaca News",
      headline, summary: (n.summary || "").trim().slice(0, 1200), url: n.url, tickers, published_at: n.created_at,
    });
  }
  for (let i = 0; i < rows.length; i += 10) {
    const res = await Promise.all(rows.slice(i, i + 10).map((r) => insertNews(r).catch(() => false)));
    added += res.filter(Boolean).length;
  }
  return added;
}

let cikMap: { at: number; map: Map<number, string> } | null = null;
async function getCikMap() {
  if (cikMap && Date.now() - cikMap.at < 6 * 3600e3) return cikMap.map;
  const res = await fetch("https://www.sec.gov/files/company_tickers.json", { headers: { "User-Agent": secUA() }, cache: "no-store" });
  if (!res.ok) throw new Error(`SEC tickers ${res.status}`);
  const j = (await res.json()) as Record<string, { cik_str: number; ticker: string }>;
  const map = new Map<number, string>();
  for (const v of Object.values(j)) if (!map.has(v.cik_str)) map.set(v.cik_str, v.ticker.toUpperCase());
  cikMap = { at: Date.now(), map };
  return map;
}

async function ingestEdgar() {
  const res = await fetch("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&start=0&count=100&output=atom", { headers: { "User-Agent": secUA() }, cache: "no-store" });
  if (!res.ok) throw new Error(`EDGAR feed ${res.status} ${(await res.text()).slice(0, 160).replace(/\s+/g, " ")}`);
  const xml = await res.text();
  const map = await getCikMap();
  let added = 0;
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const title = (e.match(/<title>([^<]*)<\/title>/)?.[1] ?? "").trim();
    const cik = Number(title.match(/\((\d{10})\)/)?.[1]);
    const ticker = map.get(cik);
    if (!ticker || !inUniverse(ticker)) continue;
    const link = e.match(/<link[^>]*href="([^"]+)"/)?.[1];
    const updated = e.match(/<updated>([^<]*)<\/updated>/)?.[1];
    const acc = e.match(/accession-number=([\d-]+)/)?.[1];
    if (!link || !updated || !acc) continue;
    const body = stripTags(e.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] ?? "");
    const items = [...body.matchAll(/Item\s+(\d\.\d{2}):\s*([^\n]+)/g)].map((x) => `Item ${x[1]}: ${x[2].trim()}`);
    // 9.01 alone (exhibits) is never a trade reason
    if (!items.length || items.every((i) => i.startsWith("Item 9.01"))) continue;
    const name = title.replace(/^8-K\s*-\s*/, "").replace(/\s*\(\d{10}\).*$/, "");
    if (await insertNews({
      id: `sec:${acc}:${ticker}`, source_key: "sec:8-K", source_name: "SEC EDGAR",
      headline: `${name} (${ticker}) files Form 8-K: ${items.map((i) => i.replace(/^Item /, "")).join("; ").slice(0, 240)}`,
      summary: `SEC Form 8-K filed ${body.match(/Filed:\s*([\d-]+)/)?.[1] ?? ""} by ${name}. ${items.join(". ")}.`,
      url: link, tickers: [ticker], published_at: updated,
    })) added++;
  }
  return added;
}

export async function ingestNews() {
  const [{ c }] = await q<{ c: string }>("SELECT count(*)::text c FROM news_items");
  const first = Number(c) === 0;
  const out: Record<string, number | string> = stats;
  try { out.alpaca = await ingestAlpaca(first); } catch (e: any) { out.alpaca = "error"; await log("error", `ingest alpaca: ${e.message}`); }
  try { out.edgar = await ingestEdgar(); } catch (e: any) { out.edgar = "error"; await log("error", `ingest edgar: ${e.message}`); }
  return out;
}

// A trade link must open for the reviewer. Dead = 404/410/5xx/DNS failure. Some publishers answer bots with 403/429 but open fine in a browser.
export async function checkUrl(url: string): Promise<{ ok: boolean; status: number }> {
  const host = (() => { try { return new URL(url).hostname; } catch { return ""; } })();
  const lenient = /(benzinga\.com|sec\.gov|businesswire\.com|prnewswire\.com|globenewswire\.com|reuters\.com|wsj\.com|marketwatch\.com|cnbc\.com)$/.test(host);
  for (const method of ["HEAD", "GET"]) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 9000);
      const res = await fetch(url, { method, redirect: "follow", signal: ctl.signal, headers: { "User-Agent": host.endsWith("sec.gov") ? secUA() : BROWSER_UA, Accept: "text/html,*/*" }, cache: "no-store" });
      clearTimeout(t);
      if (res.status < 400) return { ok: true, status: res.status };
      if (method === "GET" && lenient && [401, 403, 429].includes(res.status)) return { ok: true, status: res.status };
      if (method === "GET") return { ok: false, status: res.status };
    } catch { if (method === "GET") return { ok: false, status: 0 }; }
  }
  return { ok: false, status: 0 };
}
