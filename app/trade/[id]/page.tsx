import { tierOf } from "@/lib/reliability";
import { notFound } from "next/navigation";
import { tradeById } from "@/lib/data";
import { getConfig } from "@/lib/config";
import { loadTradeBars } from "@/lib/tradechart";
import { fmtIST, money } from "@/lib/time";
import PriceChart, { Marker, Level } from "@/components/PriceChart";
import { Metric, Money, Pane, Pct, Pill, Ticker, Title } from "@/components/ui";

import { PagedTable } from "@/components/Paged";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const dur = (ms: number) => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : m < 1440 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} days`; };

export default async function TradePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  const t = await tradeById(Number(id));
  if (!t) notFound();
  const [{ bars, tf }, cfg] = await Promise.all([loadTradeBars(t), getConfig()]);
  const entry = t.entry_price as number | null;
  const opened = t.opened_at as string | null;
  const closed = t.closed_at as string | null;

  const inTrade = bars.filter((b) => opened && new Date(b.t) >= new Date(opened) && (!closed || new Date(b.t) <= new Date(closed)));
  const mfe = entry && inTrade.length ? (Math.max(...inTrade.map((b) => b.h)) / entry - 1) * 100 : null;
  const mae = entry && inTrade.length ? (Math.min(...inTrade.map((b) => b.l)) / entry - 1) * 100 : null;
  const last = bars.length ? bars[bars.length - 1].c : null;
  const live = !closed && entry && last ? (last / entry - 1) * 100 : null;

  const markers: Marker[] = [];
  if (t.news_published_at && bars.length) {
    const nb = bars.reduce((a, b) => (Math.abs(+new Date(b.t) - +new Date(t.news_published_at)) < Math.abs(+new Date(a.t) - +new Date(t.news_published_at)) ? b : a), bars[0]);
    markers.push({ t: t.news_published_at, price: nb.c, label: "News", kind: "news" });
  }
  if (entry && opened) markers.push({ t: opened, price: entry, label: `Buy ${money(entry)}`, kind: "entry" });
  if (t.exit_price && closed) markers.push({ t: closed, price: t.exit_price, label: `Sell ${money(t.exit_price)}`, kind: "exit" });
  const levels: Level[] = [];
  if (entry) {
    levels.push({ price: entry, label: "Entry" });
    // The levels this trade actually used (volatility-based; the stop may have been raised since entry).
    const sp = t.stop_price ?? entry * (1 - cfg.config.stop_loss_pct / 100), tg = t.target_price ?? entry * (1 + cfg.config.take_profit_pct / 100);
    if (t.initial_stop_price && t.stop_price && t.stop_price > t.initial_stop_price + 0.005) levels.push({ price: t.initial_stop_price, label: `First stop ${money(t.initial_stop_price)}` });
    levels.push({ price: sp, label: `${t.stop_price && t.initial_stop_price && t.stop_price > t.initial_stop_price + 0.005 ? "Raised stop" : "Stop"} ${money(sp)}` });
    levels.push({ price: tg, label: `Target ${money(tg)}` });
  }
  const tableBars = (inTrade.length ? inTrade : bars).slice(0, 600);

  return (
    <>
      <a className="back" href="/karthik#trades">← All trades</a>
      <Title h={`Trade #${t.trade_no ?? t.id}: ${t.ticker}`} sub={<>{t.headline}</>} />
      <div className="metrics">
        <Metric k="Status" v={<Pill s={t.status} />} f={t.exit_reason ?? (t.status === "open" ? "Position is open" : "")} />
        <Metric k="Entry → exit" v={`${entry ? money(entry) : "-"} → ${t.exit_price ? money(t.exit_price) : last ? money(last) : "-"}`} f={t.qty ? `${t.qty} shares · ${money(t.size_value, 0)} at entry` : ""} />
        <Metric k="Profit / loss" v={t.pnl != null ? <Money n={t.pnl} /> : live != null ? <Pct n={live} /> : "-"} f={t.ret_pct != null ? <Pct n={t.ret_pct} /> : live != null ? "unrealised" : ""} />
        <Metric k="Held for" v={opened ? dur((closed ? +new Date(closed) : Date.now()) - +new Date(opened)) : "-"} f={opened ? `${fmtIST(opened)}${closed ? ` → ${fmtIST(closed)}` : ""}` : ""} />
      </div>

      <Pane title={`${t.ticker} price during the trade`} right={`${tf} bars · IEX feed`}>
        <PriceChart bars={bars} markers={markers} levels={levels} />
        <div className="legend" style={{ paddingTop: 0 }}><span>Stop and target are set from the stock's own daily volatility. The stop moves up (never down) once the trade is in profit. Orders are placed at the broker when the trade opens.</span></div>
      </Pane>

      {t.memo && (
        <Pane title="Investment memo (written when the trade was placed)">
          <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.65, padding: "4px 18px 14px", fontSize: 13 }}>{t.memo}</div>
        </Pane>
      )}

      <div className="split even">
        <Pane title="Why the system bought">
          <ul className="list">
            <li>{t.reason}</li>
            <li className="muted">Event: <b>{t.event_type}</b> · confidence {(t.confidence * 100).toFixed(0)}% · materiality {t.materiality ?? "-"}/10</li>
            <li>News: {t.headline}<div className="mono"><a href={t.source_url} target="_blank" rel="noreferrer">{t.source_url}</a></div><div className="muted mono">Source: {t.source_name ?? t.source_key} ({tierOf(t.source_key, t.source_url).label}) · trust at entry {(t.trust_at_entry * 100).toFixed(0)}% · published {t.news_published_at ? fmtIST(t.news_published_at) : "-"}</div></li>
          </ul>
        </Pane>
        <Pane title="Trade statistics">
          <div className="kv">
            <div><div className="k">Best price reached (MFE)</div><div className="vv">{mfe != null ? <Pct n={mfe} /> : "-"}</div></div>
            <div><div className="k">Worst price reached (MAE)</div><div className="vv">{mae != null ? <Pct n={mae} /> : "-"}</div></div>
            <div><div className="k">News → entry delay</div><div className="vv">{t.news_published_at && opened ? dur(+new Date(opened) - +new Date(t.news_published_at)) : "-"}</div></div>
            <div><div className="k">Bars in the trade</div><div className="vv">{inTrade.length}</div></div>
            <div><div className="k">Entry order</div><div className="vv mono">{t.entry_order_id ?? "-"}</div></div>
            <div><div className="k">Exit order</div><div className="vv mono">{t.exit_order_id ?? "-"}</div></div>
          </div>
        </Pane>
      </div>

      <Pane title="Chart data for this trade" right={<><a href={`/api/trade/${t.id}/bars?format=csv`}>Download CSV</a> · <a href={`/api/trade/${t.id}/bars`}>JSON</a></>}>
        <PagedTable head={<tr><th>Time (IST)</th><th className="num">Open</th><th className="num">High</th><th className="num">Low</th><th className="num">Close</th><th className="num">Volume (IEX)</th></tr>}>
            {tableBars.length === 0 && <tr><td colSpan={6} className="muted">No bars returned for this window yet.</td></tr>}
            {tableBars.map((b) => (<tr key={b.t}><td className="mono">{fmtIST(b.t)}</td><td className="num">{b.o.toFixed(2)}</td><td className="num">{b.h.toFixed(2)}</td><td className="num">{b.l.toFixed(2)}</td><td className="num">{b.c.toFixed(2)}</td><td className="num">{b.v.toLocaleString()}</td></tr>))}
          </PagedTable>
        <div className="legend" style={{ padding: "10px 18px" }}><span>Showing bars from entry{closed ? " to exit" : " to now"}. {tableBars.length} rows. Download the CSV for the full window including the lead-up to the news.</span></div>
      </Pane>
      <Ticker t={t.ticker} sub="See the full stock chart" />
    </>
  );
}
