import { overview, costs, sourcesTable, decisionsLog, emailsLog, configHistory, recentErrors } from "@/lib/data";
import { describeConfig } from "@/lib/config";
import { fmtIST, money } from "@/lib/time";
import { EquityChart, Metric, Money, Pane, Pct, Pill, Title } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function Karthik() {
  const [o, c, src, dec, mails, hist, errs] = await Promise.all([overview(), costs(), sourcesTable(), decisionsLog(), emailsLog(), configHistory(), recentErrors()]);
  const latestDay = c.daily[0];
  const winRate = o.closed.length ? (o.wins / o.closed.length) * 100 : null;
  return (
    <>
      <Title h="Full picture" sub={`PAPER ACCOUNT ONLY · EVERY TRADE WITH ITS REASON AND SOURCE · LAST DATA ${o.lastUpdate ? fmtIST(o.lastUpdate) : "NOT YET"}`} />
      <div className="metrics">
        <Metric k="Portfolio value" v={money(o.equity)} f={<><Money n={o.equity - 100000} /> · <Pct n={o.ret} /></>} />
        <Metric k="Cash" v={money(o.cash)} f={`${((o.cash / o.equity) * 100).toFixed(1)}% OF PORTFOLIO`} />
        <Metric k="Completed trades" v={`${o.closed.length} / 20`} f={`${o.wins} PROFITABLE · REALISED ${money(o.realised)}`} />
        <Metric k="Open positions" v={o.open.length} f={`${money(o.positionsValue, 0)} INVESTED`} />
      </div>
      <div className="metrics">
        <Metric k="Running cost, latest day" v={money(latestDay ? Number(latestDay.cost) : 0, 4)} f={latestDay ? `${String(latestDay.d).slice(0, 10)} · ${latestDay.calls} AI CALLS` : "NO USAGE YET"} />
        <Metric k="Running cost, total" v={money(c.total, 4)} f="AI USAGE · HOSTING ON FREE TIERS" />
        <Metric k="Win rate" v={winRate == null ? "-" : `${winRate.toFixed(0)}%`} f={`${o.closed.length} CLOSED`} />
        <Metric k="Rules version" v={`v${o.cfg.id}`} f={o.cfg.config.trading_paused ? "ENTRIES PAUSED" : "ENTRIES ACTIVE"} />
      </div>

      <div className="split">
        <section className="pane"><EquityChart series={o.series} /></section>
        <Pane title="Open positions" right={`${o.open.length}`}>
          <div className="tw"><table>
            <thead><tr><th>Stock</th><th>Status</th><th className="num">Qty</th><th className="num">Entry</th></tr></thead>
            <tbody>
              {o.open.length === 0 && <tr><td colSpan={4} className="muted mono">NONE.</td></tr>}
              {o.open.map((t: any) => (<tr key={t.id}><td><b>{t.ticker}</b></td><td><Pill s={t.status} /></td><td className="num">{t.qty}</td><td className="num">{t.entry_price ? money(t.entry_price) : "-"}</td></tr>))}
            </tbody>
          </table></div>
        </Pane>
      </div>

      <Pane title="All trades" right={`${o.trades.length}`} id="trades">
        <div className="tw"><table>
          <thead><tr><th>#</th><th>Stock</th><th>Status</th><th className="num">Qty</th><th className="num">Entry</th><th className="num">Exit</th><th className="num">P&amp;L</th><th>Reason</th><th>News and link</th><th>Exit reason</th></tr></thead>
          <tbody>
            {o.trades.length === 0 && <tr><td colSpan={10} className="muted mono">NO TRADES YET.</td></tr>}
            {o.trades.map((t: any) => (
              <tr key={t.id}>
                <td className="mono">{t.id}</td>
                <td><b>{t.ticker}</b><div className="muted mono">{t.event_type}</div></td>
                <td><Pill s={t.status} /></td>
                <td className="num">{t.qty}</td>
                <td className="num">{t.entry_price ? money(t.entry_price) : "-"}<div className="muted">{fmtIST(t.opened_at ?? t.created_at)}</div></td>
                <td className="num">{t.exit_price ? money(t.exit_price) : "-"}<div className="muted">{t.closed_at ? fmtIST(t.closed_at) : ""}</div></td>
                <td className="num">{t.pnl != null ? <><Money n={t.pnl} /><div><Pct n={t.ret_pct} /></div></> : "-"}</td>
                <td style={{ minWidth: 220 }}>{t.reason}<div className="muted mono">CONF {(t.confidence * 100).toFixed(0)}% · TRUST {(t.trust_at_entry * 100).toFixed(0)}%</div></td>
                <td style={{ minWidth: 220 }}>{t.headline}<div className="mono"><a href={t.source_url} target="_blank" rel="noreferrer">{t.source_url}</a></div></td>
                <td className="muted" style={{ minWidth: 150 }}>{t.exit_reason ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </Pane>

      <div className="split even">
        <Pane title="Decisions log (why the system said no)">
          <div className="tw"><table>
            <thead><tr><th>When</th><th>Stock</th><th>Outcome</th><th>Reason</th></tr></thead>
            <tbody>
              {dec.length === 0 && <tr><td colSpan={4} className="muted mono">NOTHING YET.</td></tr>}
              {dec.map((d: any) => (<tr key={d.id}><td className="mono">{fmtIST(d.ts)}</td><td>{d.ticker}</td><td><Pill s={d.outcome} /></td><td>{d.reason}</td></tr>))}
            </tbody>
          </table></div>
        </Pane>
        <Pane title="News source trust (learned)">
          <div className="tw"><table>
            <thead><tr><th>Source</th><th className="num">Trust</th><th className="num">W</th><th className="num">L</th><th className="num">N</th></tr></thead>
            <tbody>
              {src.length === 0 && <tr><td colSpan={5} className="muted mono">SOURCES APPEAR AFTER THE FIRST TRADES.</td></tr>}
              {src.map((s: any) => (<tr key={s.key}><td className="mono">{s.key}</td><td className="num">{((s.alpha / (s.alpha + s.beta)) * 100).toFixed(0)}%</td><td className="num">{s.wins}</td><td className="num">{s.losses}</td><td className="num">{s.n}</td></tr>))}
            </tbody>
          </table></div>
        </Pane>
      </div>

      <div className="split even">
        <Pane title="Daily running cost" id="cost">
          <div className="tw"><table>
            <thead><tr><th>Day (US/Eastern)</th><th className="num">AI calls</th><th className="num">Tokens in / out</th><th className="num">Cost (USD)</th></tr></thead>
            <tbody>
              {c.daily.length === 0 && <tr><td colSpan={4} className="muted mono">NO USAGE YET.</td></tr>}
              {c.daily.map((d: any) => (<tr key={String(d.d)}><td className="mono">{String(d.d).slice(0, 10)}</td><td className="num">{d.calls}</td><td className="num">{d.tin} / {d.tout}</td><td className="num">{money(Number(d.cost), 4)}</td></tr>))}
            </tbody>
          </table></div>
          <div className="foot" style={{ paddingBottom: 14 }}>ESTIMATED FROM TOKEN COUNTS AT PUBLISHED MODEL PRICES. VERCEL, NEON, GITHUB ACTIONS AND RESEND RUN ON FREE TIERS: $0.</div>
        </Pane>
        <Pane title="Rules in force" right={`v${o.cfg.id}`} id="rules">
          <ul className="list">{describeConfig(o.cfg.config).map((l) => <li key={l} className="mono">{l}</li>)}</ul>
          <div className="tw"><table>
            <thead><tr><th>Ver</th><th>When</th><th>Source</th><th>Note</th></tr></thead>
            <tbody>{hist.map((h: any) => (<tr key={h.id}><td className="mono">v{h.id}</td><td className="mono">{fmtIST(h.created_at)}</td><td className="mono">{h.source}</td><td>{h.note}</td></tr>))}</tbody>
          </table></div>
        </Pane>
      </div>

      <Pane title="Emails" id="emails">
        <div className="tw"><table>
          <thead><tr><th>When</th><th>Dir</th><th>From</th><th>Subject</th><th>Handling</th></tr></thead>
          <tbody>
            {mails.length === 0 && <tr><td colSpan={5} className="muted mono">NO EMAILS YET.</td></tr>}
            {mails.map((m: any) => (<tr key={m.id}><td className="mono">{fmtIST(m.ts)}</td><td className="mono">{m.direction}</td><td className="mono">{m.from_addr}</td><td>{m.subject}</td><td className="muted">{m.classification ? `${m.classification}: ${m.action_taken ?? ""}` : ""}</td></tr>))}
          </tbody>
        </table></div>
      </Pane>

      {errs.length > 0 && (
        <Pane title="Recent system errors">
          <ul className="list">{errs.map((e: any, i: number) => <li key={i} className="mono">{fmtIST(e.ts)} · {e.msg}</li>)}</ul>
        </Pane>
      )}
      <div className="foot">PRACTICE-MONEY EXERCISE · NOT INVESTMENT ADVICE</div>
    </>
  );
}
