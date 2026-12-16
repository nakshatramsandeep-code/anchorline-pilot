import { overview, costs, sourcesTable, scansLog, decisionsLog, emailsLog, configHistory, learning, reliabilityTable } from "@/lib/data";
import { describeConfig } from "@/lib/config";
import { fmtIST, money } from "@/lib/time";
import { EquityChart, Metric, Money, Pane, Pct, Pill, Ticker, Title } from "@/components/ui";

import { PagedTable, PagedList } from "@/components/Paged";
import { getBackdrop } from "@/lib/select";
import { etParts } from "@/lib/time";
export const dynamic = "force-dynamic";

const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "source"; } };

export default async function Karthik() {
  const [o, c, src, scans, dec, mails, hist, lr, rel] = await Promise.all([overview(), costs(), sourcesTable(), scansLog(), decisionsLog(), emailsLog(), configHistory(), learning(), reliabilityTable()]);
  const et = etParts();
  const bd = await getBackdrop(et.date, et.minutes).catch(() => null);
  const sectorRows = bd ? Object.entries(bd.sectors).map(([name, v]) => ({ name, ...v })) : [];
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

      <section className="pane"><EquityChart series={o.hseries} holdings title="Portfolio value" /></section>

      <Pane title="Market backdrop and selection checks" right={bd ? bd.level : "n/a"}>
        <div className="muted" style={{ padding: "0 0 10px" }}>
          {bd ? bd.text : "The market backdrop could not be read right now."}
        </div>
        <PagedTable head={<tr><th>Sector</th><th>Fund</th><th className="num">Today</th><th className="num">5 days</th></tr>}>
          {sectorRows.length === 0 && <tr><td colSpan={4} className="muted">No sector data right now.</td></tr>}
          {sectorRows.map((r) => (
            <tr key={r.name}><td>{r.name}</td><td className="mono">{r.etf}</td>
              <td className="num">{r.today == null ? "-" : <Pct n={r.today} />}</td><td className="num">{r.d5 == null ? "-" : <Pct n={r.d5} />}</td></tr>
          ))}
        </PagedTable>
        <div className="muted" style={{ padding: "10px 0 0" }}>
          Every candidate must also pass: an event-type weight (mergers, approvals and guidance rank above analyst calls, which need 0.7 confidence), a check that the price has not already jumped since the news, and a liquidity floor. A weak market or a falling sector shrinks new positions.
        </div>
      </Pane>

      <Pane title="Open positions" right={`${o.open.length}`}>
          <PagedTable head={<tr><th>Stock</th><th className="num">Qty</th><th className="num">Avg</th><th className="num">Live</th><th className="num">Invested</th><th className="num">Value</th><th className="num">Returns</th></tr>}>
              {o.open.length === 0 && <tr><td colSpan={7} className="muted">No open positions.</td></tr>}
              {o.open.map((t: any) => (<tr key={t.id}><td><Ticker t={t.ticker} sub={<a href={`/trade/${t.id}`}>trade #{t.trade_no ?? t.id}</a>} /></td>{(() => { const p = o.live[t.ticker]; return p ? (<><td className="num">{p.qty}</td><td className="num">{money(p.avg)}</td><td className="num">{money(p.price)}</td><td className="num">{money(p.cost)}</td><td className="num">{money(p.value)}</td><td className="num"><Money n={p.pl} /><br /><Pct n={p.plPct} /></td></>) : (<><td className="num">{t.qty}</td><td className="num">{t.entry_price ? money(t.entry_price) : "-"}</td><td className="num">-</td><td className="num">-</td><td className="num">-</td><td className="num"><Pill s={t.status} /></td></>); })()}</tr>))}
            </PagedTable>
        </Pane>

      <Pane title="All trades" right={`${o.trades.length}`} id="trades">
        <PagedTable head={<tr><th>No.</th><th>Stock</th><th className="num">Entry</th><th className="num">Exit</th><th className="num">P&amp;L</th><th>Why we traded, and the source</th><th>How it ended</th></tr>}>
            {o.trades.length === 0 && <tr><td colSpan={7} className="muted">No trades yet.</td></tr>}
            {o.trades.map((t: any) => (
              <tr key={t.id}>
                <td className="mono"><a href={`/trade/${t.id}`}>#{t.trade_no ?? t.id}</a></td>
                <td><b>{t.ticker}</b><div className="muted">{t.event_type}</div><div style={{ marginTop: 4 }}><Pill s={t.status} /></div></td>
                <td className="num">{t.entry_price ? money(t.entry_price) : "-"}<div className="muted">{t.qty} sh</div><div className="muted">{fmtIST(t.opened_at ?? t.created_at)}</div></td>
                <td className="num">{t.exit_price ? money(t.exit_price) : "-"}<div className="muted">{t.closed_at ? fmtIST(t.closed_at) : ""}</div></td>
                <td className="num">{t.pnl != null ? <><Money n={t.pnl} /><div><Pct n={t.ret_pct} /></div></> : "-"}</td>
                <td style={{ minWidth: 200, maxWidth: 360 }}>{t.reason}<div className="muted">Confidence {(t.confidence * 100).toFixed(0)}% · source trust {(t.trust_at_entry * 100).toFixed(0)}%</div><div className="muted">{t.headline}</div><div className="mono"><a href={t.source_url} target="_blank" rel="noreferrer">{hostOf(t.source_url)} ↗</a></div></td>
                <td className="muted" style={{ minWidth: 120, maxWidth: 220 }}>{t.exit_reason ?? "-"}</td>
              </tr>
            ))}
          </PagedTable>
      </Pane>

      <div className="split even">
        <Pane title="Decisions log (entries, rejections and stop changes)">
          <PagedTable head={<tr><th>When</th><th>Stock</th><th>Outcome</th><th>Reason</th></tr>}>
              {dec.length === 0 && <tr><td colSpan={4} className="muted">Nothing yet.</td></tr>}
              {dec.map((d: any) => (<tr key={d.id}><td className="mono">{fmtIST(d.ts)}</td><td>{d.ticker ? <a href={`/stock/${d.ticker}`}>{d.ticker}</a> : ""}</td><td><Pill s={d.outcome} /></td><td>{d.reason}</td></tr>))}
            </PagedTable>
        </Pane>
        <Pane title="News source trust (learned from live and closed trades)">
          <PagedTable head={<tr><th>Source</th><th className="num">Trust</th><th className="num">W</th><th className="num">L</th><th className="num">N</th></tr>}>
              {src.length === 0 && <tr><td colSpan={5} className="muted">Sources appear once a trade has been open for an hour.</td></tr>}
              {src.map((s: any) => (<tr key={s.key}><td className="mono">{s.key}</td><td className="num">{((s.alpha / (s.alpha + s.beta)) * 100).toFixed(0)}%</td><td className="num">{s.wins}</td><td className="num">{s.losses}</td><td className="num">{s.n}</td></tr>))}
            </PagedTable>
        </Pane>
      </div>

      <div className="split even">
        <Pane title="What the system has learned (from live and closed trades)">
          <PagedTable head={<tr><th>Condition</th><th>Value</th><th className="num">Evidence</th><th className="num">Trades</th></tr>}>
            {lr.stats.length === 0 && <tr><td colSpan={4} className="muted">Learning starts once a new trade has been open for an hour.</td></tr>}
            {lr.stats.map((x: any) => (<tr key={x.dim + x.bucket}><td>{String(x.dim).replace("_", " ")}</td><td>{x.bucket}</td><td className="num">{((x.alpha / (x.alpha + x.beta)) * 100).toFixed(0)}%</td><td className="num">{x.n}</td></tr>))}
          </PagedTable>
        </Pane>
        <Pane title="Filters checked against what happened next">
          <PagedTable head={<tr><th>Why it was turned down</th><th className="num">Cases</th><th className="num">Measured</th><th className="num">Move</th><th className="num">Up</th></tr>}>
            {lr.shadow.length === 0 && <tr><td colSpan={5} className="muted">Nothing turned down yet. Each rejected stock is followed afterwards to see whether the filter was right.</td></tr>}
            {lr.shadow.map((x: any) => (<tr key={x.cls}><td>{x.cls}</td><td className="num">{x.n}</td><td className="num">{x.measured}</td><td className="num">{x.mean_ret == null ? "-" : <Pct n={Number(x.mean_ret)} />}</td><td className="num">{x.win_rate == null ? "-" : `${(Number(x.win_rate) * 100).toFixed(0)}%`}</td></tr>))}
          </PagedTable>
        </Pane>
      </div>

      <div className="split even">
        <Pane title="Source reliability (reliable outlets only)">
          <PagedTable head={<tr><th>Publisher</th><th>Reliability</th><th className="num">Items</th><th className="num">Signals</th><th className="num">Trades</th></tr>}>
            {rel.length === 0 && <tr><td colSpan={5} className="muted">No news captured yet.</td></tr>}
            {rel.map((r: any) => (<tr key={r.source_key}><td className="mono">{r.source_key}</td><td>{r.tierLabel}</td><td className="num">{r.items}</td><td className="num">{r.signals}</td><td className="num">{r.trades}</td></tr>))}
          </PagedTable>
        </Pane>
        <Pane title="Automatic rule tuning">
          <PagedList>
            {lr.tuned.length === 0 && <li className="muted">No automatic changes yet. The system only tunes after enough closed trades, one small step at a time, inside fixed limits, and every change is saved as a rules version.</li>}
            {lr.tuned.map((t: any) => (<li key={t.id}><span className="mono">{fmtIST(t.created_at)}</span> · {t.note}</li>))}
          </PagedList>
        </Pane>
      </div>

      <Pane title="News scans (rate-limited)" right={`${scans.length} recent`} id="scans">
        <PagedTable head={<tr><th>When</th><th>Type</th><th className="num">New items</th><th className="num">Read</th><th className="num">Signals</th><th className="num">AI calls</th><th>Note</th></tr>}>
            {scans.length === 0 && <tr><td colSpan={7} className="muted">No scans yet. Scans run about once an hour around the clock (every 25+ minutes while the market is open), at most 40 a day.</td></tr>}
            {scans.map((x: any) => (<tr key={x.id}><td className="mono">{fmtIST(x.ts)}</td><td>{x.kind === "session" ? "Market open" : "Off-hours"}</td><td className="num">{x.added}</td><td className="num">{x.analyzed} / {x.item_limit}</td><td className="num">{x.signals}</td><td className="num">{x.calls}</td><td>{x.note}</td></tr>))}
          </PagedTable>
        <div className="foot" style={{ paddingBottom: 14 }}>Sources: Alpaca news (Benzinga), SEC 8-K, PR Newswire (needs a ticker in the text), FDA (company must be named in the text), Federal Reserve (market context only, never a buy trigger). News older than 18 hours is dropped. AI judging is capped at 40 calls a day. Text that looks like instructions aimed at an AI is blocked before any AI sees it and listed in the decisions log.</div>
      </Pane>

      <div className="split even">
        <Pane title="Daily running cost" id="cost">
          <PagedTable head={<tr><th>Day (US/Eastern)</th><th className="num">AI calls</th><th className="num">Tokens in / out</th><th className="num">Cost (USD)</th></tr>}>
              {c.daily.length === 0 && <tr><td colSpan={4} className="muted">No usage yet.</td></tr>}
              {c.daily.map((d: any) => (<tr key={String(d.d)}><td className="mono">{String(d.d).slice(0, 10)}</td><td className="num">{d.calls}</td><td className="num">{d.tin} / {d.tout}</td><td className="num">{money(Number(d.cost), 4)}</td></tr>))}
            </PagedTable>
          <div className="foot" style={{ paddingBottom: 14 }}>Estimated from token counts at published model prices. Vercel, Neon, GitHub Actions and Resend run on free tiers: $0.</div>
        </Pane>
        <Pane title="Rules in force" right={`v${o.cfg.id}`} id="rules">
          <PagedList>{describeConfig(o.cfg.config).map((l) => <li key={l} className="mono">{l}</li>)}</PagedList>
          <PagedTable head={<tr><th>Ver</th><th>When</th><th>Source</th><th>Note</th></tr>}>{hist.map((h: any) => (<tr key={h.id}><td className="mono">v{h.id}</td><td className="mono">{fmtIST(h.created_at)}</td><td className="mono">{h.source}</td><td>{h.note}</td></tr>))}</PagedTable>
        </Pane>
      </div>

      <Pane title="Emails" id="emails">
        <PagedTable head={<tr><th>When</th><th>Dir</th><th>From</th><th>Subject</th><th>Handling</th></tr>}>
            {mails.length === 0 && <tr><td colSpan={5} className="muted">No emails yet.</td></tr>}
            {mails.map((m: any) => (<tr key={m.id}><td className="mono">{fmtIST(m.ts)}</td><td className="mono">{m.direction}</td><td className="mono">{m.from_addr}</td><td>{m.subject}</td><td className="muted">{m.classification ? `${m.classification}: ${m.action_taken ?? ""}` : ""}</td></tr>))}
          </PagedTable>
      </Pane>

      <div className="foot">Practice-money exercise · not investment advice</div>
    </>
  );
}
