import { overview } from "@/lib/data";
import { fmtIST, money } from "@/lib/time";
import { EquityChart, Metric, Money, Pane, Pct, Pill, Title } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function Anand() {
  const o = await overview();
  const best = [...o.closed].sort((a, b) => b.pnl - a.pnl)[0];
  const worst = [...o.closed].sort((a, b) => a.pnl - b.pnl)[0];
  const winRate = o.closed.length ? (o.wins / o.closed.length) * 100 : null;
  const gain = o.equity - 100000;
  const deployed = o.equity ? (o.positionsValue / o.equity) * 100 : 0;
  return (
    <>
      <Title h="How the portfolio is doing" sub={`$100,000 practice account · no real money · updated ${o.lastUpdate ? fmtIST(o.lastUpdate) : "When trading starts"}`} />
      <div className="metrics">
        <Metric k="Portfolio value" v={money(o.equity)} f={<><Money n={gain} /> · <Pct n={o.ret} /></>} />
        <Metric k="Completed trades" v={`${o.closed.length} / 20`} f={winRate == null ? "No closed trades yet" : `${winRate.toFixed(0)}% profitable`} />
        <Metric k="Capital in market" v={`${deployed.toFixed(0)}%`} f={`${o.open.length} open · rest in cash`} />
        <Metric k="Realised P&L" v={<Money n={o.realised} />} f="From sold positions" />
      </div>
      <div className="split">
        <section className="pane"><EquityChart series={o.series} /></section>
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
        <div className="tw"><table>
          <thead><tr><th>Stock</th><th>Status</th><th className="num">Qty</th><th className="num">Bought at</th><th>Why</th></tr></thead>
          <tbody>
            {o.open.length === 0 && <tr><td colSpan={5} className="muted">All cash. No open positions.</td></tr>}
            {o.open.map((t: any) => (
              <tr key={t.id}><td><b>{t.ticker}</b></td><td><Pill s={t.status} /></td><td className="num">{t.qty}</td><td className="num">{t.entry_price ? money(t.entry_price) : "-"}</td><td>{t.reason}</td></tr>
            ))}
          </tbody>
        </table></div>
      </Pane>
      <div className="foot">Practice-money exercise · not investment advice</div>
    </>
  );
}
