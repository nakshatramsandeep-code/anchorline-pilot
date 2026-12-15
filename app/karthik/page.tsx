import { overview, costs, sourcesTable, scansLog, decisionsLog, emailsLog, configHistory, recentErrors } from "@/lib/data";
import { describeConfig } from "@/lib/config";
import { fmtIST, money } from "@/lib/time";
import { EquityChart, Metric, Money, Pane, Pct, Pill, Ticker, Title } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function Karthik() {
  const [o, c, src, scans, dec, mails, hist, errs] = await Promise.all([overview(), costs(), sourcesTable(), scansLog(), decisionsLog(), emailsLog(), configHistory(), recentErrors()]);
  const latestDay = c.daily[0];
  const winRate = o.closed.length ? (o.wins / o.closed.length) * 100 : null;
  return (
    <>
      <Title h="Full picture" sub={`Paper account only · every trade with its reason and source · prices live · last read ${o.lastUpdate ? fmtIST(o.lastUpdate) : "not yet"}`} />
      <div className="metrics">
        <Metric k="Portfolio value" v={money(o.positionsValue)} f={o.invested > 0 ? <><Money n={o.unreal} /> · <Pct n={o.unrealPct} /> on invested</> : "Nothing invested yet"} />
        <Metric k="Invested" v={money(o.invested)} f={<>today <Money n={o.dayPl} /></>} />
        <Metric k="Completed trades" v={o.closed.length} f={`${o.wins} profitable · realised ${money(o.realised)}`} />
        <Metric k="Open positions" v={o.open.length} f={`worth ${money(o.positionsValue, 0)} now`} />
      </div>
      <div className="metrics">
        <Metric k="Running cost, latest day" v={money(latestDay ? Number(latestDay.cost) : 0, 4)} f={latestDay ? `${String(latestDay.d).slice(0, 10)} · ${latestDay.calls} AI calls` : "No usage yet"} />
        <Metric k="Cash" v={money(o.cash)} f={`${o.equity ? ((o.cash / o.equity) * 100).toFixed(1) : 0}% of the $${Math.round(o.equity).toLocaleString("en-US")} account`} />
        <Metric k="Win rate" v={winRate == null ? "-" : `${winRate.toFixed(0)}%`} f={`${o.closed.length} closed`} />
        <Metric k="Rules version" v={`v${o.cfg.id}`} f={o.cfg.config.trading_paused ? "Entries paused" : "Entries active"} />
      </div>

      <div className="split">
        <section className="pane"><EquityChart series={o.hseries} holdings title="Portfolio value" /></section>
        <Pane title="Open positions" right={`${o.open.length}`}>
          <div className="tw"><table>
            <thead><tr><th>Stock</th><th className="num">Qty</th><th className="num">Avg</th><th className="num">Live</th><th className="num">Invested</th><th className="num">Value</th><th className="num">Returns</th></tr></thead>
            <tbody>
              {o.open.length === 0 && <tr><td colSpan={7} className="muted">No open positions.</td></tr>}
              {o.open.map((t: any) => (<tr key={t.id}><td><Ticker t={t.ticker} sub={<a href={`/trade/${t.id}`}>trade #{t.id}</a>} /></td>{(() => { const p = o.live[t.ticker]; return p ? (<><td className="num">{p.qty}</td><td className="num">{money(p.avg)}</td><td className="num">{money(p.price)}</td><td className="num">{money(p.cost)}</td><td className="num">{money(p.value)}</td><td className="num"><Money n={p.pl} /><br /><Pct n={p.plPct} /></td></>) : (<><td className="num">{t.qty}</td><td className="num">{t.entry_price ? money(t.entry_price) : "-"}</td><td className="num">-</td><td className="num">-</td><td className="num">-</td><td className="num"><Pill s={t.status} /></td></>); })()}</tr>))}
            </tbody>
          </table></div>
        </Pane>
      </div>

      <Pane title="All trades" right={`${o.trades.length}`} id="trades">
        <div className="tw"><table>
          <thead><tr><th>Trade</th><th>Stock</th><th>Status</th><th className="num">Qty</th><th className="num">Entry</th><th className="num">Exit</th><th className="num">P&amp;L</th><th>Reason</th><th>News and link</th><th>Exit reason</th></tr></thead>
          <tbody>
            {o.trades.length === 0 && <tr><td colSpan={10} className="muted">No trades yet.</td></tr>}
            {o.trades.map((t: any) => (
              <tr key={t.id}>
                <td className="mono">{t.id}</td>
                <td><b>{t.ticker}</b><div className="muted">{t.event_type}</div></td>
                <td><Pill s={t.status} /></td>
                <td className="num">{t.qty}</td>
                <td className="num">{t.entry_price ? money(t.entry_price) : "-"}<div className="muted">{fmtIST(t.opened_at ?? t.created_at)}</div></td>
                <td className="num">{t.exit_price ? money(t.exit_price) : "-"}<div className="muted">{t.closed_at ? fmtIST(t.closed_at) : ""}</div></td>
                <td className="num">{t.pnl != null ? <><Money n={t.pnl} /><div><Pct n={t.ret_pct} /></div></> : "-"}</td>
                <td style={{ minWidth: 220 }}>{t.reason}<div className="muted">Confidence {(t.confidence * 100).toFixed(0)}% · source trust {(t.trust_at_entry * 100).toFixed(0)}%</div></td>
                <td style={{ minWidth: 220 }}>{t.headline}<div className="mono"><a href={t.source_url} target="_blank" rel="noreferrer">{t.source_url}</a></div></td>
                <td className="muted" style={{ minWidth: 150 }}>{t.exit_reason ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </Pane>

      <div className="split even">
        <Pane title="Decisions log (entries, rejections and stop changes)">
          <div className="tw"><table>
            <thead><tr><th>When</th><th>Stock</th><th>Outcome</th><th>Reason</th></tr></thead>
            <tbody>
              {dec.length === 0 && <tr><td colSpan={4} className="muted">Nothing yet.</td></tr>}
              {dec.map((d: any) => (<tr key={d.id}><td className="mono">{fmtIST(d.ts)}</td><td>{d.ticker ? <a href={`/stock/${d.ticker}`}>{d.ticker}</a> : ""}</td><td><Pill s={d.outcome} /></td><td>{d.reason}</td></tr>))}
            </tbody>
          </table></div>
        </Pane>
        <Pane title="News source trust (learned from live and closed trades)">
          <div className="tw"><table>
            <thead><tr><th>Source</th><th className="num">Trust</th><th className="num">W</th><th className="num">L</th><th className="num">N</th></tr></thead>
            <tbody>
              {src.length === 0 && <tr><td colSpan={5} className="muted">Sources appear once a trade has been open for an hour.</td></tr>}
              {src.map((s: any) => (<tr key={s.key}><td className="mono">{s.key}</td><td className="num">{((s.alpha / (s.alpha + s.beta)) * 100).toFixed(0)}%</td><td className="num">{s.wins}</td><td className="num">{s.losses}</td><td className="num">{s.n}</td></tr>))}
            </tbody>
          </table></div>
        </Pane>
      </div>

      <Pane title="News scans (rate-limited)" right={`${scans.length} recent`} id="scans">
        <div className="tw"><table>
          <thead><tr><th>When</th><th>Type</th><th className="num">New items</th><th className="num">Read</th><th className="num">Signals</th><th className="num">AI calls</th><th>Note</th></tr></thead>
          <tbody>
            {scans.length === 0 && <tr><td colSpan={7} className="muted">No scans yet. Scans run about once an hour around the clock (every 25+ minutes while the market is open), at most 40 a day.</td></tr>}
            {scans.map((x: any) => (<tr key={x.id}><td className="mono">{fmtIST(x.ts)}</td><td>{x.kind === "session" ? "Market open" : "Off-hours"}</td><td className="num">{x.added}</td><td className="num">{x.analyzed} / {x.item_limit}</td><td className="num">{x.signals}</td><td className="num">{x.calls}</td><td>{x.note}</td></tr>))}
          </tbody>
        </table></div>
        <div className="foot" style={{ paddingBottom: 14 }}>Sources: Alpaca news (Benzinga), SEC 8-K, PR Newswire (needs a ticker in the text), FDA (company must be named in the text), Federal Reserve (market context only, never a buy trigger). News older than 18 hours is dropped. AI judging is capped at 40 calls a day. Text that looks like instructions aimed at an AI is blocked before any AI sees it and listed in the decisions log.</div>
      </Pane>

      <div className="split even">
        <Pane title="Daily running cost" id="cost">
          <div className="tw"><table>
            <thead><tr><th>Day (US/Eastern)</th><th className="num">AI calls</th><th className="num">Tokens in / out</th><th className="num">Cost (USD)</th></tr></thead>
            <tbody>
              {c.daily.length === 0 && <tr><td colSpan={4} className="muted">No usage yet.</td></tr>}
              {c.daily.map((d: any) => (<tr key={String(d.d)}><td className="mono">{String(d.d).slice(0, 10)}</td><td className="num">{d.calls}</td><td className="num">{d.tin} / {d.tout}</td><td className="num">{money(Number(d.cost), 4)}</td></tr>))}
            </tbody>
          </table></div>
          <div className="foot" style={{ paddingBottom: 14 }}>Estimated from token counts at published model prices. Vercel, Neon, GitHub Actions and Resend run on free tiers: $0.</div>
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
            {mails.length === 0 && <tr><td colSpan={5} className="muted">No emails yet.</td></tr>}
            {mails.map((m: any) => (<tr key={m.id}><td className="mono">{fmtIST(m.ts)}</td><td className="mono">{m.direction}</td><td className="mono">{m.from_addr}</td><td>{m.subject}</td><td className="muted">{m.classification ? `${m.classification}: ${m.action_taken ?? ""}` : ""}</td></tr>))}
          </tbody>
        </table></div>
      </Pane>

      {errs.length > 0 && (
        <Pane title="Recent system errors">
          <ul className="list">{errs.map((e: any, i: number) => <li key={i} className="mono">{fmtIST(e.ts)} · {e.msg}</li>)}</ul>
        </Pane>
      )}
      <div className="foot">Practice-money exercise · not investment advice</div>
    </>
  );
}
