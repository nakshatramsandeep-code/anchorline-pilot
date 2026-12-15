import { notFound } from "next/navigation";
import { tradesForTicker, newsForTicker } from "@/lib/data";
import { getBars, timeframeFor } from "@/lib/bars";
import { sectorOf, inUniverse } from "@/lib/universe";
import { getTA, levels } from "@/lib/ta";
import { getConfig } from "@/lib/config";
import { fmtIST, money } from "@/lib/time";
import PriceChart, { Marker } from "@/components/PriceChart";
import { Metric, Money, Pane, Pct, Pill, Title } from "@/components/ui";

import { PagedTable, PagedList } from "@/components/Paged";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const etDate = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(iso));

export default async function StockPage({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  const sym = symbol.toUpperCase();
  if (!/^[A-Z.]{1,6}$/.test(sym)) notFound();
  const start = new Date(Date.now() - 8 * 86400e3).toISOString();
  const tf = timeframeFor(start);
  const todayET = etDate(new Date().toISOString());
  const [bars, trades, news, ta, cfg] = await Promise.all([getBars(sym, tf, start), tradesForTicker(sym), newsForTicker(sym), getTA(sym, todayET).catch(() => null), getConfig()]);
  const lv = levels(ta?.atrPct ?? null, cfg.config);
  if (!bars.length && !trades.length && !news.length && !inUniverse(sym)) notFound();

  const markers: Marker[] = [];
  for (const t of trades) {
    if (t.entry_price && t.opened_at) markers.push({ t: t.opened_at, price: t.entry_price, label: `#${t.trade_no ?? t.id} Buy`, kind: "entry" });
    if (t.exit_price && t.closed_at) markers.push({ t: t.closed_at, price: t.exit_price, label: `#${t.trade_no ?? t.id} Sell`, kind: "exit" });
  }
  const last = bars.length ? bars[bars.length - 1] : null;
  const days = [...new Set(bars.map((b) => etDate(b.t)))];
  const prevClose = days.length > 1 ? [...bars].reverse().find((b) => etDate(b.t) === days[days.length - 2])?.c ?? null : null;
  const dayChg = last && prevClose ? (last.c / prevClose - 1) * 100 : null;
  const hi = bars.length ? Math.max(...bars.map((b) => b.h)) : null, lo = bars.length ? Math.min(...bars.map((b) => b.l)) : null;
  const totalPnl = trades.reduce((s, t) => s + Number(t.pnl || 0), 0);
  const open = trades.find((t) => ["entering", "open", "exiting"].includes(t.status));

  return (
    <>
      <a className="back" href="/stocks">← All stocks</a>
      <Title h={`${sym}`} sub={`${sectorOf(sym)} · last ${tf} bars over the past 8 days · Alpaca IEX feed`} />
      <div className="metrics">
        <Metric k="Last price" v={last ? money(last.c) : "-"} f={last ? fmtIST(last.t) : "no data"} />
        <Metric k="Change vs prior session" v={<Pct n={dayChg} />} f={prevClose ? `prior close ${money(prevClose)}` : ""} />
        <Metric k="8-day range" v={lo && hi ? `${money(lo, 2)} – ${money(hi, 2)}` : "-"} f="low – high" />
        <Metric k="Volatility (daily ATR)" v={ta ? `${ta.atrPct.toFixed(1)}%` : "-"} f={ta ? `Would use stop −${lv.stopPct}% / target +${lv.targetPct}%` : "not enough history"} />
        <Metric k="Trend and momentum" v={ta?.rsi != null ? `RSI ${ta.rsi.toFixed(0)}` : "-"} f={ta?.sma50 ? `${((ta.price / ta.sma50 - 1) * 100).toFixed(1)}% vs 50-day average` : ta?.sma20 ? `${((ta.price / ta.sma20 - 1) * 100).toFixed(1)}% vs 20-day average` : ""} />
        <Metric k="Our trades in this stock" v={trades.length} f={trades.length ? <>Realised <Money n={totalPnl} />{open ? ` · position ${open.status}` : ""}</> : "none yet"} />
      </div>
      <Pane title={`${sym} price`} right={markers.length ? "Buys and sells marked on the chart" : "No trades in this stock yet"}>
        <PriceChart bars={bars} markers={markers} ranges />
      </Pane>
      <div className="split even">
        <Pane title="Our trades in this stock">
          <PagedTable head={<tr><th>Trade</th><th>Status</th><th className="num">Entry</th><th className="num">Exit</th><th className="num">P&amp;L</th></tr>}>
              {trades.length === 0 && <tr><td colSpan={5} className="muted">No trades yet.</td></tr>}
              {trades.map((t: any) => (<tr key={t.id}><td><a href={`/trade/${t.id}`}>#{t.trade_no ?? t.id}</a><div className="muted mono">{fmtIST(t.opened_at ?? t.created_at)}</div></td><td><Pill s={t.status} /></td><td className="num">{t.entry_price ? money(t.entry_price) : "-"}</td><td className="num">{t.exit_price ? money(t.exit_price) : "-"}</td><td className="num">{t.pnl != null ? <Money n={t.pnl} /> : "-"}</td></tr>))}
            </PagedTable>
        </Pane>
        <Pane title="Recent news and what the system made of it">
          <PagedList>
            {news.length === 0 && <li className="muted">No news captured for this stock yet.</li>}
            {news.map((n: any) => (
              <li key={n.id}>
                <a href={n.url} target="_blank" rel="noreferrer">{n.headline}</a>
                <div className="muted mono">{n.source_name} · {fmtIST(n.published_at)}{n.direction ? ` · ${n.direction} ${(n.confidence * 100).toFixed(0)}% (materiality ${n.materiality}/10) → ${n.status}${n.status_reason ? `: ${n.status_reason}` : ""}` : " · no signal"}</div>
              </li>
            ))}
          </PagedList>
        </Pane>
      </div>
    </>
  );
}
