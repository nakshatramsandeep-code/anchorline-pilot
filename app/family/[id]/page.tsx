import { notFound } from "next/navigation";
import { overview, families, family } from "@/lib/data";
import { fmtIST, money } from "@/lib/time";
import { EquityChart, Money, Pct, Stat } from "@/components/ui";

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
      <h1>{f.name}: your share of the portfolio</h1>
      <div className="sub">Point of contact: {f.contact} · your family owns {f.share_pct}% of the practice portfolio · updated {o.lastUpdate ? fmtIST(o.lastUpdate) : "when trading starts"}</div>
      <div className="fam" style={{ marginBottom: 14 }}>
        {all.map((x: any) => (<a key={x.id} href={`/family/${x.id}`} className={x.id === fid ? "on" : ""}>{x.name.replace(" Family", "")}</a>))}
      </div>
      <div className="grid">
        <Stat k="Your share is worth" v={money(value)} s={<>started at {money(start, 0)}</>} />
        <Stat k="Gain / loss" v={<Money n={value - start} />} s={<Pct n={o.ret} />} />
        <Stat k="Your cash" v={money(o.cash * share)} s="uninvested" />
        <Stat k="Completed trades (whole portfolio)" v={o.closed.length} s={`${o.wins} profitable`} />
      </div>
      <h2>Your share over time</h2>
      <EquityChart series={o.series} base={100000} scale={share} />
      <h2>What your share is invested in</h2>
      <div className="wrap"><table>
        <thead><tr><th>Stock</th><th>Why we bought it</th><th>Bought</th><th>Your amount invested</th></tr></thead>
        <tbody>
          {o.open.length === 0 && <tr><td colSpan={4} className="small">Everything is in cash right now.</td></tr>}
          {o.open.map((t: any) => (<tr key={t.id}><td><b>{t.ticker}</b></td><td>{t.reason}<div className="small"><a href={t.source_url} target="_blank" rel="noreferrer">news source</a></div></td><td>{t.entry_price ? fmtIST(t.opened_at) : "pending"}</td><td>{t.entry_price ? money(t.entry_price * t.qty * share) : "-"}</td></tr>))}
        </tbody>
      </table></div>
      <h2>Recently sold</h2>
      <div className="wrap"><table>
        <thead><tr><th>Stock</th><th>Result</th><th>Your gain / loss</th><th>Sold</th></tr></thead>
        <tbody>
          {o.closed.length === 0 && <tr><td colSpan={4} className="small">No positions sold yet.</td></tr>}
          {o.closed.slice(0, 15).map((t: any) => (<tr key={t.id}><td><b>{t.ticker}</b></td><td><Pct n={t.ret_pct} /></td><td><Money n={t.pnl * share} /></td><td>{fmtIST(t.closed_at)}</td></tr>))}
        </tbody>
      </table></div>
      <div className="small" style={{ marginTop: 14 }}>Practice-money exercise, not investment advice. This is a representative view; each of the 14 families has the same layout with its own share.</div>
    </>
  );
}
