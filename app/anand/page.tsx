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
      <Title h="How the portfolio is doing" sub={`$100,000 PRACTICE ACCOUNT · NO REAL MONEY · UPDATED ${o.lastUpdate ? fmtIST(o.lastUpdate) : "WHEN TRADING STARTS"}`} />
      <div className="metrics">
        <Metric k="Portfolio value" v={money(o.equity)} f={<><Money n={gain} /> · <Pct n={o.ret} /></>} />
        <Metric k="Completed trades" v={`${o.closed.length} / 20`} f={winRate == null ? "NO CLOSED TRADES YET" : `${winRate.toFixed(0)}% PROFITABLE`} />
        <Metric k="Capital in market" v={`${deployed.toFixed(0)}%`} f={`${o.open.length} OPEN · REST CASH`} />
        <Metric k="Realised P&L" v={<Money n={o.realised} />} f="FROM SOLD POSITIONS" />
      </div>
      <div className="split">
        <section className="pane"><EquityChart series={o.series} /></section>
        <Pane title="Highlights">
          <ul className="list">
            <li>NO STOCK ABOVE <b>10%</b> OF PORTFOLIO. EVERY POSITION SOLD WITHIN <b>3</b> TRADING DAYS.</li>
            <li>{best ? <>BEST TRADE: <b>{best.ticker}</b> <Money n={best.pnl} /></> : "NO COMPLETED TRADES YET."}</li>
            <li>{worst && worst.pnl < 0 ? <>WEAKEST TRADE: <b>{worst.ticker}</b> <Money n={worst.pnl} /></> : "NO LOSING TRADES SO FAR."}</li>
            <li>HOLDING: {o.open.length ? o.open.map((t: any) => t.ticker).join(", ") : "NOTHING (ALL CASH)"}</li>
          </ul>
        </Pane>
      </div>
      <Pane title="Current positions" right={`${o.open.length} OPEN`}>
        <div className="tw"><table>
          <thead><tr><th>Stock</th><th>Status</th><th className="num">Qty</th><th className="num">Bought at</th><th>Why</th></tr></thead>
          <tbody>
            {o.open.length === 0 && <tr><td colSpan={5} className="muted mono">ALL CASH. NO OPEN POSITIONS.</td></tr>}
            {o.open.map((t: any) => (
              <tr key={t.id}><td><b>{t.ticker}</b></td><td><Pill s={t.status} /></td><td className="num">{t.qty}</td><td className="num">{t.entry_price ? money(t.entry_price) : "-"}</td><td>{t.reason}</td></tr>
            ))}
          </tbody>
        </table></div>
      </Pane>
      <div className="foot">PRACTICE-MONEY EXERCISE · NOT INVESTMENT ADVICE</div>
    </>
  );
}
