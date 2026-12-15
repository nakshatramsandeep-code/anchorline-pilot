import { overview, costs, sourcesTable, decisionsLog, emailsLog, configHistory, recentErrors } from "@/lib/data";
import { describeConfig } from "@/lib/config";
import { fmtIST, money, pct } from "@/lib/time";
import { EquityChart, Money, Pct, Stat } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function Karthik() {
  const [o, c, src, dec, mails, hist, errs] = await Promise.all([overview(), costs(), sourcesTable(), decisionsLog(), emailsLog(), configHistory(), recentErrors()]);
  const todayCost = c.daily[0];
  return (
    <>
      <h1>Full picture</h1>
      <div className="sub">Paper account only · every trade, its reason and source · last data {o.lastUpdate ? fmtIST(o.lastUpdate) : "not yet"}</div>

      <div className="grid">
        <Stat k="Portfolio value" v={money(o.equity)} s={<><Pct n={o.ret} /> since the $100,000 start</>} />
        <Stat k="Cash" v={money(o.cash)} s={`${((o.cash / o.equity) * 100).toFixed(1)}% of portfolio`} />
        <Stat k="Completed trades" v={`${o.closed.length} / 20`} s={`${o.wins} profitable · realised ${money(o.realised)}`} />
        <Stat k="Open positions" v={o.open.length} s={`${money(o.positionsValue, 0)} invested`} />
        <Stat k="Running cost, latest day" v={money(todayCost ? Number(todayCost.cost) : 0, 4)} s={`${money(c.total, 4)} total (LLM usage; hosting is on free tiers)`} />
      </div>

      <h2>Portfolio value</h2>
      <EquityChart series={o.series} />

      <h2>All trades ({o.trades.length})</h2>
      <div className="wrap"><table>
        <thead><tr><th>#</th><th>Stock</th><th>Status</th><th>Qty</th><th>Entry</th><th>Exit</th><th>P&amp;L</th><th>Why (reason)</th><th>News and link</th><th>Exit reason</th></tr></thead>
        <tbody>
          {o.trades.length === 0 && <tr><td colSpan={10} className="small">No trades yet.</td></tr>}
          {o.trades.map((t: any) => (
            <tr key={t.id}>
              <td>{t.id}</td>
              <td><b>{t.ticker}</b><div className="small">{t.event_type}</div></td>
              <td><span className={`pill ${t.status}`}>{t.status}</span></td>
              <td>{t.qty}</td>
              <td>{t.entry_price ? money(t.entry_price) : "-"}<div className="small">{fmtIST(t.opened_at ?? t.created_at)}</div></td>
              <td>{t.exit_price ? money(t.exit_price) : "-"}<div className="small">{t.closed_at ? fmtIST(t.closed_at) : ""}</div></td>
              <td>{t.pnl != null ? <><Money n={t.pnl} /><div className="small"><Pct n={t.ret_pct} /></div></> : "-"}</td>
              <td style={{ minWidth: 220 }}>{t.reason}<div className="small">confidence {(t.confidence * 100).toFixed(0)}% · source trust {(t.trust_at_entry * 100).toFixed(0)}%</div></td>
              <td style={{ minWidth: 220 }}>{t.headline}<div className="small"><a href={t.source_url} target="_blank" rel="noreferrer">{t.source_url}</a></div></td>
              <td className="small" style={{ minWidth: 160 }}>{t.exit_reason ?? "-"}</td>
            </tr>
          ))}
        </tbody>
      </table></div>

      <h2>Daily running cost</h2>
      <div className="wrap"><table>
        <thead><tr><th>Day (US/Eastern)</th><th>AI calls</th><th>Tokens in / out</th><th>AI cost (USD)</th></tr></thead>
        <tbody>
          {c.daily.length === 0 && <tr><td colSpan={4} className="small">No usage yet.</td></tr>}
          {c.daily.map((d: any) => (<tr key={String(d.d)}><td>{String(d.d).slice(0, 10)}</td><td>{d.calls}</td><td>{d.tin} / {d.tout}</td><td>{money(Number(d.cost), 4)}</td></tr>))}
        </tbody>
      </table></div>
      <div className="small" style={{ marginTop: 6 }}>Cost is estimated from token counts at published model prices. Hosting (Vercel, Neon, GitHub Actions, Resend) runs on free tiers: $0.</div>

      <h2>Rules in force (latest version v{o.cfg.id})</h2>
      <div className="card"><ul className="plain">{describeConfig(o.cfg.config).map((l) => <li key={l}>{l}</li>)}</ul></div>
      <div className="wrap" style={{ marginTop: 10 }}><table>
        <thead><tr><th>Version</th><th>When</th><th>Source</th><th>Note</th></tr></thead>
        <tbody>{hist.map((h: any) => (<tr key={h.id}><td>v{h.id}</td><td>{fmtIST(h.created_at)}</td><td>{h.source}</td><td>{h.note}</td></tr>))}</tbody>
      </table></div>

      <h2>Decisions log (why the system said no)</h2>
      <div className="wrap"><table>
        <thead><tr><th>When</th><th>Stock</th><th>Outcome</th><th>Reason</th></tr></thead>
        <tbody>
          {dec.length === 0 && <tr><td colSpan={4} className="small">Nothing yet.</td></tr>}
          {dec.map((d: any) => (<tr key={d.id}><td>{fmtIST(d.ts)}</td><td>{d.ticker}</td><td>{d.outcome}</td><td>{d.reason}</td></tr>))}
        </tbody>
      </table></div>

      <h2>News source trust (learned from closed trades)</h2>
      <div className="wrap"><table>
        <thead><tr><th>Source</th><th>Trust</th><th>Wins</th><th>Losses</th><th>Closed trades</th></tr></thead>
        <tbody>
          {src.length === 0 && <tr><td colSpan={5} className="small">Sources appear after the first trades.</td></tr>}
          {src.map((s: any) => (<tr key={s.key}><td>{s.key}</td><td>{((s.alpha / (s.alpha + s.beta)) * 100).toFixed(0)}%</td><td>{s.wins}</td><td>{s.losses}</td><td>{s.n}</td></tr>))}
        </tbody>
      </table></div>

      <h2>Emails</h2>
      <div className="wrap"><table>
        <thead><tr><th>When</th><th>Dir</th><th>From</th><th>Subject</th><th>Handling</th></tr></thead>
        <tbody>
          {mails.length === 0 && <tr><td colSpan={5} className="small">No emails yet.</td></tr>}
          {mails.map((m: any) => (<tr key={m.id}><td>{fmtIST(m.ts)}</td><td>{m.direction}</td><td>{m.from_addr}</td><td>{m.subject}</td><td className="small">{m.classification ? `${m.classification}: ${m.action_taken ?? ""}` : ""}</td></tr>))}
        </tbody>
      </table></div>

      {errs.length > 0 && (<>
        <h2>Recent system errors</h2>
        <div className="card small">{errs.map((e: any, i: number) => <div key={i}>{fmtIST(e.ts)} · {e.msg}</div>)}</div>
      </>)}
    </>
  );
}
