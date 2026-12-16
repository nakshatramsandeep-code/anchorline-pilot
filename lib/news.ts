import { q, log } from "./db";
import { getNews } from "./alpaca";
import { inUniverse, UNIVERSE } from "./universe";
import { LIMITS } from "./limits";
import { clean, detect, safeUrl } from "./guard";

function mailAddr(): string {
  const f = process.env.MAIL_FROM || "";
  const m = f.match(/<([^>]+)>/);
  return (m ? m[1] : f) || "pilot@example.com";
}
// SEC asks automated clients to identify themselves. Other feeds get an honest identifier too.
const secUA = () => `Anchorline Capital Pilot ${mailAddr()}`;
const feedUA = () => `AnchorlinePilot/1.0 (paper-trading research; ${mailAddr()})`;
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const stripTags = (s: string) => decode(s).replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/[ \t]+/g, " ").replace(/\n\s*/g, "\n").trim();
const maxAgeMs = () => LIMITS.newsMaxAgeH * 3600e3;
const fresh = (iso: string) => { const t = new Date(iso).getTime(); return Number.isFinite(t) && Date.now() - t <= maxAgeMs() && t < Date.now() + 3600e3; };

type NewsRow = { id: string; source_key: string; source_name: string; headline: string; summary: string; url: string; tickers: string[]; published_at: string; kind?: "news" | "context" };

async function insertNews(n: NewsRow) {
  // Untrusted text: strip markup and hidden characters, and refuse non-web links.
  n = { ...n, headline: clean(n.headline, 400), summary: clean(n.summary, 1200) };
  if (!n.headline || !safeUrl(n.url)) return false;
  const dup = await q("SELECT 1 FROM news_items WHERE headline = $1 LIMIT 1", [n.headline]);
  if (dup.length) return false;
  // Text that tries to instruct the system is stored (so it is visible and auditable) but never reaches the AI or a trade.
  const f = detect(n.headline, n.summary);
  const r = await q(
    `INSERT INTO news_items(id, source_key, source_name, headline, summary, url, tickers, published_at, kind, analyzed, flag)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO NOTHING RETURNING id`,
    [n.id, n.source_key, n.source_name, n.headline, n.summary, n.url, n.tickers, n.published_at, n.kind ?? "news", f.flagged, f.flagged ? f.reasons.join("; ") : null],
  );
  if (r.length && f.flagged) {
    await q("INSERT INTO decisions(ticker, outcome, reason) VALUES ($1,'rejected',$2)", [n.tickers[0] ?? null, `Blocked possible prompt injection in news from ${n.source_name} ("${n.headline.slice(0, 80)}"): ${f.reasons.join("; ")}. Not analysed, no trade.`]);
    await log("warn", `injection blocked in news ${n.id}: ${f.reasons.join("; ")}`);
    return false;
  }
  return r.length > 0;
}
async function insertMany(rows: NewsRow[]) {
  let added = 0;
  for (let i = 0; i < rows.length; i += 10) {
    const res = await Promise.all(rows.slice(i, i + 10).map((r) => insertNews(r).catch(() => false)));
    added += res.filter(Boolean).length;
  }
  return added;
}

// The publisher is the registrable domain of the article link, e.g. "marketscreener.com". Trust is learned per publisher.
function publisher(url: string): string {
  try { return new URL(url).hostname.replace(/^(www|m|amp|finance|markets)\./, "").toLowerCase(); } catch { return ""; }
}

// ---------- Alpaca news (names tickers) ----------
async function ingestAlpaca(firstRun: boolean) {
  const start = new Date(Date.now() - maxAgeMs()).toISOString();
  const items = await getNews(start, firstRun ? 4 : 2, Object.keys(UNIVERSE));
  const rows: NewsRow[] = [];
  const seen = new Set<string>();
  for (const n of items) {
    if (!n.url || !n.headline) continue;
    const all = n.symbols ?? [];
    const tickers = all.filter(inUniverse);
    if (!tickers.length || all.length > 3) continue; // listicles / market roundups are noise
    const headline = n.headline.trim();
    if (seen.has(headline) || !fresh(n.created_at)) continue;
    seen.add(headline);
    const pub = publisher(n.url) || (n.source || "unknown").toLowerCase();
    rows.push({ id: `alpaca:${n.id}`, source_key: `news:${pub}`, source_name: pub, headline, summary: (n.summary || "").trim().slice(0, 1200), url: n.url, tickers, published_at: n.created_at });
  }
  return insertMany(rows);
}

// ---------- SEC EDGAR 8-K ----------
let cikMap: { at: number; map: Map<number, string> } | null = null;
async function getCikMap() {
  if (cikMap && Date.now() - cikMap.at < 6 * 3600e3) return cikMap.map;
  const res = await fetch("https://www.sec.gov/files/company_tickers.json", { headers: { "User-Agent": secUA() }, cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`SEC tickers ${res.status}`);
  const j = (await res.json()) as Record<string, { cik_str: number; ticker: string }>;
  const map = new Map<number, string>();
  for (const v of Object.values(j)) if (!map.has(v.cik_str)) map.set(v.cik_str, v.ticker.toUpperCase());
  cikMap = { at: Date.now(), map };
  return map;
}

async function ingestEdgar() {
  const res = await fetch("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&start=0&count=100&output=atom", { headers: { "User-Agent": secUA() }, cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`EDGAR feed ${res.status} ${(await res.text()).slice(0, 160).replace(/\s+/g, " ")}`);
  const xml = await res.text();
  const map = await getCikMap();
  const rows: NewsRow[] = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const title = (e.match(/<title>([^<]*)<\/title>/)?.[1] ?? "").trim();
    const cik = Number(title.match(/\((\d{10})\)/)?.[1]);
    const ticker = map.get(cik);
    if (!ticker || !inUniverse(ticker)) continue;
    const link = e.match(/<link[^>]*href="([^"]+)"/)?.[1];
    const updated = e.match(/<updated>([^<]*)<\/updated>/)?.[1];
    const acc = e.match(/accession-number=([\d-]+)/)?.[1];
    if (!link || !updated || !acc || !fresh(updated)) continue;
    const body = stripTags(e.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] ?? "");
    const items = [...body.matchAll(/Item\s+(\d\.\d{2}):\s*([^\n]+)/g)].map((x) => `Item ${x[1]}: ${x[2].trim()}`);
    if (!items.length || items.every((i) => i.startsWith("Item 9.01"))) continue; // exhibits only
    const name = title.replace(/^8-K\s*-\s*/, "").replace(/\s*\(\d{10}\).*$/, "");
    rows.push({
      id: `sec:${acc}:${ticker}`, source_key: "sec:8-K", source_name: "SEC EDGAR",
      headline: `${name} (${ticker}) files Form 8-K: ${items.map((i) => i.replace(/^Item /, "")).join("; ").slice(0, 240)}`,
      summary: `SEC Form 8-K filed ${body.match(/Filed:\s*([\d-]+)/)?.[1] ?? ""} by ${name}. ${items.join(". ")}.`,
      url: link, tickers: [ticker], published_at: updated,
    });
  }
  return insertMany(rows);
}

// ---------- RSS helpers ----------
type RssItem = { title: string; link: string; date: string | null; desc: string };
const tagText = (x: string, tag: string) => {
  const m = x.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? stripTags(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")) : "";
};
function parseRss(xml: string): RssItem[] {
  return [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)].map((m) => {
    const d = tagText(m[1], "pubDate") || tagText(m[1], "dc:date");
    const t = d ? new Date(d).getTime() : NaN;
    return { title: tagText(m[1], "title"), link: tagText(m[1], "link"), date: Number.isFinite(t) ? new Date(t).toISOString() : null, desc: tagText(m[1], "description") };
  });
}
async function fetchRss(url: string): Promise<RssItem[]> {
  const res = await fetch(url, { headers: { "User-Agent": feedUA(), Accept: "application/rss+xml, application/xml, text/xml, */*" }, cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
  return parseRss(await res.text());
}
const hash = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

// ---------- Wires: PR Newswire. A buy needs a ticker named in the text, e.g. "NASDAQ: ABC". ----------
// GlobeNewswire answers automated requests with "Access Denied", so it is not used.
const EXCH = /\b(?:NASDAQ|Nasdaq|NYSE(?:\s+American)?|NYSE\s+Arca)\s*[:\-]\s*([A-Z]{1,5}(?:\.[A-Z])?)\b/g;
async function ingestWires() {
  const items = await fetchRss("https://www.prnewswire.com/rss/news-releases-list.rss");
  const rows: NewsRow[] = [];
  for (const it of items) {
    if (!it.title || !it.link || !it.date || !fresh(it.date)) continue;
    const text = `${it.title} ${it.desc}`;
    const tickers = [...new Set([...text.matchAll(EXCH)].map((m) => m[1].toUpperCase()))].filter(inUniverse);
    if (!tickers.length || tickers.length > 2) continue;
    rows.push({ id: `wire:prn:${hash(it.link)}`, source_key: "wire:prnewswire", source_name: "PR Newswire", headline: it.title.slice(0, 400), summary: it.desc.slice(0, 1200), url: it.link, tickers, published_at: it.date });
  }
  return insertMany(rows);
}

// ---------- FDA press releases: rarely name a ticker, so the judge must quote the company name from the text ----------
async function ingestFda() {
  const items = await fetchRss(process.env.FDA_RSS_URL || "https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/press-releases/rss.xml");
  const rows: NewsRow[] = [];
  for (const it of items) {
    if (!it.title || !it.link || !it.date || !fresh(it.date)) continue;
    rows.push({ id: `fda:${hash(it.link)}`, source_key: "fda:press", source_name: "FDA", headline: it.title.slice(0, 400), summary: it.desc.slice(0, 1200), url: it.link, tickers: [], published_at: it.date });
  }
  return insertMany(rows);
}

// ---------- Federal Reserve: market context only, never a buy trigger ----------
async function ingestFed() {
  const items = await fetchRss("https://www.federalreserve.gov/feeds/press_all.xml");
  const rows: NewsRow[] = [];
  for (const it of items) {
    if (!it.title || !it.link || !it.date || Date.now() - new Date(it.date).getTime() > 7 * 86400e3) continue;
    rows.push({ id: `fed:${hash(it.link)}`, source_key: "fed:press", source_name: "Federal Reserve", headline: it.title.slice(0, 400), summary: it.desc.slice(0, 600), url: it.link, tickers: [], published_at: it.date, kind: "context" });
  }
  return insertMany(rows);
}

// Each source fails independently.
export async function ingestNews() {
  const [{ c }] = await q<{ c: string }>("SELECT count(*)::text c FROM news_items");
  const first = Number(c) === 0;
  const jobs: [string, () => Promise<number>][] = [
    ["alpaca", () => ingestAlpaca(first)], ["sec_8k", ingestEdgar], ["wires", ingestWires], ["fda", ingestFda], ["fed", ingestFed],
  ];
  const settled = await Promise.allSettled(jobs.map(([, fn]) => fn()));
  const out: Record<string, number | string> = {};
  for (let i = 0; i < jobs.length; i++) {
    const r = settled[i];
    if (r.status === "fulfilled") out[jobs[i][0]] = r.value;
    else { out[jobs[i][0]] = `error: ${String(r.reason?.message ?? r.reason).slice(0, 80)}`; await log("warn", `ingest ${jobs[i][0]}: ${r.reason?.message ?? r.reason}`); }
  }
  return out;
}

// A trade link must open for the reviewer. Dead = 404/410/5xx/DNS failure. Some publishers answer bots with 403/429 but open fine in a browser.
function publicHttpUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".localhost")) return false;
    if (/^\[/.test(h) || /^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return false; // loopback, private and link-local addresses
    return true;
  } catch { return false; }
}

export async function checkUrl(url: string): Promise<{ ok: boolean; status: number }> {
  if (!publicHttpUrl(url)) return { ok: false, status: 0 };
  // Strict on purpose: the reviewers follow these links with a script or an AI tool as well as a browser. A page that answers
  // a normal browser-style request with 401/403/429 may not open for them, so only a 2xx/3xx answer counts.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 10000);
      const host = new URL(url).hostname;
      const res = await fetch(url, { method: "GET", redirect: "follow", signal: ctl.signal, headers: { "User-Agent": host.endsWith("sec.gov") ? secUA() : BROWSER_UA, Accept: "text/html,application/xhtml+xml,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9" }, cache: "no-store" });
      clearTimeout(t);
      res.body?.cancel().catch(() => {});
      if (res.status < 400) return { ok: true, status: res.status };
      // The official wire services and the SEC publish the original release or filing and open for people in a browser, but they
      // turn away datacenter addresses like ours. Those alone get the benefit of the doubt on 403/429.
      if ([403, 429].includes(res.status) && /(^|\.)(prnewswire\.com|businesswire\.com|globenewswire\.com|sec\.gov)$/.test(host)) return { ok: true, status: res.status };
      if (res.status === 404 || res.status === 410 || res.status === 403) return { ok: false, status: res.status }; // no point retrying
      if (attempt === 1) return { ok: false, status: res.status };
    } catch { if (attempt === 1) return { ok: false, status: 0 }; }
  }
  return { ok: false, status: 0 };
}
