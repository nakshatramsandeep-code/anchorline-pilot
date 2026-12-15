import { tickerStats, watchTickers } from "@/lib/data";
import { getBarsMulti } from "@/lib/bars";
import { sectorOf } from "@/lib/universe";
import { money } from "@/lib/time";
import { Money, Pane, Pct, Spark, Ticker, Title } from "@/components/ui";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export default async function Stocks() {
  const [stats, watch] = await Promise.all([tickerStats(), watchTickers(10)]);
  const traded = new Set(stats.map((s: any) => s.ticker));
  const syms = [...traded, ...watch.map((w: any) => w.ticker)].filter((v, i, a) => a.indexOf(v) === i) as string[];
  const bars = await getBarsMulti(syms, "1Hour", new Date(Date.now() - 8 * 86400e3).toISOString());
  const view = (s: string) => {
    const b = bars[s] ?? [];
    const closes = b.map((x) => x.c);
    return { closes, last: closes.length ? closes[closes.length - 1] : null, chg: closes.length > 1 ? (closes[closes.length - 1] / closes[0] - 1) * 100 : null };
  };
  return (
    <>
      <Title h="Stocks" sub="Price charts for every stock the system has traded, plus the names it is currently watching. Click a stock for the full chart with our buys and sells." />
      <Pane title="Stocks we have traded" right={`${stats.length}`}>
        <div className="tw"><table>
          <thead><tr><th>Stock</th><th>8-day chart</th><th className="num">Last</th><th className="num">8-day move</th><th className="num">Trades</th><th className="num">Open</th><th className="num">Realised P&amp;L</th></tr></thead>
          <tbody>
            {stats.length === 0 && <tr><td colSpan={7} className="muted">No trades yet. Stocks appear here after the first buy.</td></tr>}
            {stats.map((s: any) => { const v = view(s.ticker); return (
              <tr key={s.ticker}><td><Ticker t={s.ticker} sub={sectorOf(s.ticker)} /></td><td><Spark closes={v.closes} /></td><td className="num">{v.last ? money(v.last) : "-"}</td><td className="num"><Pct n={v.chg} /></td><td className="num">{s.trades}</td><td className="num">{s.open}</td><td className="num">{s.closed ? <Money n={s.pnl} /> : "-"}</td></tr>); })}
          </tbody>
        </table></div>
      </Pane>
      <Pane title="Currently on the watchlist" right="strongest bullish news in the last 48 hours">
        <div className="tw"><table>
          <thead><tr><th>Stock</th><th>8-day chart</th><th className="num">Last</th><th className="num">8-day move</th><th className="num">Signal confidence</th></tr></thead>
          <tbody>
            {watch.length === 0 && <tr><td colSpan={5} className="muted">No bullish signals right now.</td></tr>}
            {watch.map((w: any) => { const v = view(w.ticker); return (
              <tr key={w.ticker}><td><Ticker t={w.ticker} sub={sectorOf(w.ticker)} /></td><td><Spark closes={v.closes} /></td><td className="num">{v.last ? money(v.last) : "-"}</td><td className="num"><Pct n={v.chg} /></td><td className="num">{(w.conf * 100).toFixed(0)}%</td></tr>); })}
          </tbody>
        </table></div>
      </Pane>
    </>
  );
}
