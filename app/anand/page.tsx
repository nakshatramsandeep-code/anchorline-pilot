import { overview } from "@/lib/data";
import { fmtIST, money } from "@/lib/time";
import { EquityChart, Money, Pct, Stat } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function Anand() {
  const o = await overview();
  const best = [...o.closed].sort((a, b) => b.pnl - a.pnl)[0];
  const worst = [...o.closed].sort((a, b) => a.pnl - b.pnl)[0];
  const winRate = o.closed.length ? (o.wins / o.closed.length) * 100 : null;
  const gain = o.equity - 100000;
  return (
    <>
      <h1>How the portfolio is doing</h1>
      <div className="sub">A $100,000 practice account (no real money). Updated {o.lastUpdate ? fmtIST(o.lastUpdate) : "when trading starts"}.</div>
      <div className="grid">
        <Stat k="Portfolio value" v={money(o.equity)} s={<><Money n={gain} /> (<Pct n={o.ret} />) since start</>} />
        <Stat k="Completed trades" v={`${o.closed.length} of 20 needed`} s={winRate == null ? "no closed trades yet" : `${winRate.toFixed(0)}% profitable`} />
        <Stat k="Money in the market" v={`${((o.positionsValue / o.equity) * 100).toFixed(0)}%`} s={`${o.open.length} open position${o.open.length === 1 ? "" : "s"}, rest is cash`} />
        <Stat k="Realised profit / loss" v={<Money n={o.realised} />} s="from sold positions" />
      </div>
      <h2>Portfolio value over time</h2>
      <EquityChart series={o.series} />
      <h2>Highlights</h2>
      <div className="card">
        <ul className="plain">
          <li>No single stock is allowed above 10% of the portfolio, and every position is sold within 3 trading days.</li>
          <li>{best ? <>Best trade so far: <b>{best.ticker}</b> <Money n={best.pnl} /></> : "No completed trades yet."}</li>
          <li>{worst && worst.pnl < 0 ? <>Weakest trade so far: <b>{worst.ticker}</b> <Money n={worst.pnl} /></> : "No losing trades so far."}</li>
          <li>Currently holding: {o.open.length ? o.open.map((t: any) => t.ticker).join(", ") : "nothing (all cash)"}.</li>
        </ul>
      </div>
      <div className="small" style={{ marginTop: 14 }}>Practice-money exercise, not investment advice.</div>
    </>
  );
}
