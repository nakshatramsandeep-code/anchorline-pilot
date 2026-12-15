import { overview } from "@/lib/data";
import { getBarsMulti } from "@/lib/bars";
import { fmtIST, money } from "@/lib/time";
import { EquityChart, Metric, Money, Pane, Pct, Pill, Spark, Ticker, Title } from "@/components/ui";

import { PagedTable } from "@/components/Paged";
export const dynamic = "force-dynamic";

export default async function Anand() {
  const o = await overview();
  const syms = [...new Set(o.open.map((t: any) => t.ticker))] as string[];
  const bars = await getBarsMulti(syms, "1Hour", new Date(Date.now() - 8 * 86400e3).toISOString());
  const best = [...o.closed].sort((a, b) => b.pnl - a.pnl)[0];
  const worst = [...o.closed].sort((a, b) => a.pnl - b.pnl)[0];
  const winRate = o.closed.length ? (o.wins / o.closed.length) * 100 : null;
  return (
    <>
      <Title h="How the portfolio is doing" sub={`$100,000 practice account · no real money · prices live · last read ${o.lastUpdate ? fmtIST(o.lastUpdate) : "when trading starts"}`} />
      <div className="metrics">
        <Metric k="Portfolio value" v={money(o.positionsValue)} f={o.invested > 0 ? <><Money n={o.unreal} /> · <Pct n={o.unrealPct} /> on invested</> : "Nothing invested yet"} />
        <Metric k="Completed trades" v={o.closed.length} f={winRate == null ? "No closed trades yet" : `${winRate.toFixed(0)}% profitable`} />
        <Metric k="Invested" v={money(o.invested)} f={<>{o.open.length} open · today <Money n={o.dayPl} /></>} />
        <Metric k="Realised P&L" v={<Money n={o.realised} />} f="From sold positions" />
      </div>
      <div className="split">
        <section className="pane"><EquityChart series={o.hseries} holdings title="Portfolio value" /></section>
        <Pane title="Highlights">
          <ul className="list">
            <li>No stock above <b>10%</b> of the portfolio. Every position is sold within <b>3</b> trading days.</li>
            <li>{best ? <>Best trade: <b>{best.ticker}</b> <Money n={best.pnl} /></> : "No completed trades yet."}</li>
            <li>{worst && worst.pnl < 0 ? <>Weakest trade: <b>{worst.ticker}</b> <Money n={worst.pnl} /></> : "No losing trades so far."}</li>
            <li>Holding: {o.open.length ? o.open.map((t: any) => t.ticker).join(", ") : "Nothing (all cash)"}</li>
          </ul>
        </Pane>
      </div>
      <Pane title="Current positions" right={`${o.open.length} open`}>
        <PagedTable head={<tr><th>Stock</th><th>8-day chart</th><th className="num">Qty</th><th className="num">Avg price</th><th className="num">Live price</th><th className="num">Invested</th><th className="num">Current value</th><th className="num">Returns</th><th>Why</th></tr>}>
            {o.open.length === 0 && <tr><td colSpan={9} className="muted">No open positions. Everything is in cash.</td></tr>}
            {o.open.map((t: any) => (
              <tr key={t.id}><td><Ticker t={t.ticker} sub={<a href={`/trade/${t.id}`}>trade #{t.trade_no ?? t.id}</a>} /></td><td><Spark closes={(bars[t.ticker] ?? []).map((b) => b.c)} /></td>{(() => { const p = o.live[t.ticker]; return p ? (<><td className="num">{p.qty}</td><td className="num">{money(p.avg)}</td><td className="num">{money(p.price)}</td><td className="num">{money(p.cost)}</td><td className="num">{money(p.value)}</td><td className="num"><Money n={p.pl} /><br /><Pct n={p.plPct} /></td></>) : (<><td className="num">{t.qty}</td><td className="num">{t.entry_price ? money(t.entry_price) : "-"}</td><td className="num">-</td><td className="num">-</td><td className="num">-</td><td className="num"><Pill s={t.status} /></td></>); })()}<td style={{ minWidth: 160, maxWidth: 280 }}>{t.reason}</td></tr>
            ))}
          </PagedTable>
      </Pane>
      <div className="foot">Practice-money exercise · not investment advice</div>
    </>
  );
}
