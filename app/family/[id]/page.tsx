import { notFound } from "next/navigation";
import { overview, families, family } from "@/lib/data";
import { fmtIST, money } from "@/lib/time";
import { EquityChart, Metric, Money, Pane, Pct, Ticker, Title } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function FamilyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const fid = Number(id);
  if (!Number.isInteger(fid)) notFound();
  const [f, all, o] = await Promise.all([family(fid), families(), overview()]);
  if (!f) notFound();
  const share = f.share_pct / 100;
  const value = o.equity * share, start = 100000 * share;
  return (
    <>
      <Title h={`${f.name}: your share of the portfolio`} sub={`Contact ${f.contact} · owns ${f.share_pct}% of the practice portfolio · updated ${o.lastUpdate ? fmtIST(o.lastUpdate) : "When trading starts"}`} />
      <div className="chips">
        {all.map((x: any) => (<a key={x.id} href={`/family/${x.id}`} className={`btn ${x.id === fid ? "on" : ""}`}>{x.name.replace(" Family", "")}</a>))}
      </div>
      <div className="metrics">
        <Metric k="Your share is worth" v={money(value)} f={`Started at ${money(start, 0)}`} />
        <Metric k="Gain / loss" v={<Money n={value - start} />} f={<Pct n={o.ret} />} />
        <Metric k="Your cash" v={money(o.cash * share)} f="Uninvested" />
        <Metric k="Trades completed" v={o.closed.length} f={`${o.wins} profitable · whole portfolio`} />
      </div>
      <div className="split">
        <section className="pane"><EquityChart series={o.series} base={100000} scale={share} /></section>
        <Pane title="Invested in" right={`${o.open.length} positions`}>
          <div className="tw"><table>
            <thead><tr><th>Stock</th><th className="num">Your amount</th></tr></thead>
            <tbody>
              {o.open.length === 0 && <tr><td colSpan={2} className="muted">Everything is in cash.</td></tr>}
              {o.open.map((t: any) => (<tr key={t.id}><td><Ticker t={t.ticker} /><div className="muted">{t.reason}</div><a className="mono" href={`/trade/${t.id}`}>Chart</a> · <a className="mono" href={t.source_url} target="_blank" rel="noreferrer">News source</a></td><td className="num">{t.entry_price ? money(t.entry_price * t.qty * share) : "-"}</td></tr>))}
            </tbody>
          </table></div>
        </Pane>
      </div>
      <Pane title="Recently sold">
        <div className="tw"><table>
          <thead><tr><th>Stock</th><th className="num">Result</th><th className="num">Your gain / loss</th><th>Sold</th></tr></thead>
          <tbody>
            {o.closed.length === 0 && <tr><td colSpan={4} className="muted">No positions sold yet.</td></tr>}
            {o.closed.slice(0, 15).map((t: any) => (<tr key={t.id}><td><Ticker t={t.ticker} sub={<a href={`/trade/${t.id}`}>chart</a>} /></td><td className="num"><Pct n={t.ret_pct} /></td><td className="num"><Money n={t.pnl * share} /></td><td className="mono">{fmtIST(t.closed_at)}</td></tr>))}
          </tbody>
        </table></div>
      </Pane>
      <div className="foot">Practice-money exercise · not investment advice · representative view: all 14 families share this layout with their own %</div>
    </>
  );
}
