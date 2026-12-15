"use client";
import { useMemo, useState } from "react";

type P = { ts: string; v: number; inv?: number };
const PERIODS: { k: string; ms: number | null }[] = [
  { k: "1H", ms: 3600e3 }, { k: "1D", ms: 24 * 3600e3 }, { k: "3D", ms: 3 * 24 * 3600e3 }, { k: "Max", ms: null },
];
const usd = (v: number) => (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtT = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true }).format(new Date(iso)) + " IST";

export default function Chart({ series, base = 100000, scale = 1, title = "Total balance", holdings = false }: { series: P[]; base?: number; scale?: number; title?: string; holdings?: boolean }) {
  const [period, setPeriod] = useState("Max");
  const [mode, setMode] = useState<"value" | "return">("value");
  const [hi, setHi] = useState<number | null>(null);

  const data = useMemo(() => {
    const p = PERIODS.find((x) => x.k === period)!;
    const pts = series.map((s) => ({ ts: s.ts, v: s.v * scale, inv: (s.inv ?? 0) * scale }));
    const ms = p.ms;
    if (!ms || !pts.length) return pts;
    const end = new Date(pts[pts.length - 1].ts).getTime();
    const cut = pts.filter((s) => new Date(s.ts).getTime() >= end - ms);
    return cut.length >= 2 ? cut : pts.slice(-2);
  }, [series, period, scale]);

  const b = base * scale;
  const W = 1000, H = 300, LH = 222, BTOP = 244;
  // holdings: the line is what the open positions are worth, the reference is what they cost, return is on the invested amount.
  const plotP = (d: { v: number; inv: number }) => (holdings ? (mode === "value" ? d.v : d.inv > 0 ? (d.v / d.inv - 1) * 100 : 0) : mode === "value" ? d.v : ((d.v - b) / b) * 100);
  const plot = (v: number) => (mode === "value" ? v : ((v - b) / b) * 100);
  const cur = data.length ? data[data.length - 1].v : b;
  const shown = hi != null && data[hi] ? data[hi] : null;
  const pt = shown ?? (data.length ? data[data.length - 1] : { ts: "", v: 0, inv: 0 });
  const val = holdings ? pt.v : shown ? shown.v : cur;
  const from = holdings ? pt.inv : period === "Max" ? b : data.length ? data[0].v : b;
  const chg = val - from, chgPct = from ? (chg / from) * 100 : 0;

  const ys = data.map((d) => plotP(d));
  const ref = holdings ? (mode === "value" ? (data.length ? data[data.length - 1].inv : 0) : 0) : plot(from);
  const lo0 = Math.min(...ys, ref), hi0 = Math.max(...ys, ref);
  const span = hi0 - lo0 || (mode === "value" ? b * 0.004 : 0.2);
  const lo = lo0 - span * 0.2, top = hi0 + span * 0.2;
  const X = (i: number) => (data.length < 2 ? 0 : (i / (data.length - 1)) * W);
  const Y = (v: number) => LH - ((v - lo) / (top - lo)) * LH;
  const line = data.map((d, i) => `${X(i).toFixed(2)},${Y(plotP(d)).toFixed(2)}`).join(" ");
  const maxInv = Math.max(...data.map((d) => d.inv), 1);
  const bw = data.length ? Math.max(2, (W / data.length) * 0.7) : 2;

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (data.length < 2) return;
    const r = e.currentTarget.getBoundingClientRect();
    setHi(Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (data.length - 1)));
  };

  return (
    <div>
      <div className="phead">
        <span className="cap">{title}</span>
        <div className="seg">
          <button className={mode === "value" ? "on" : ""} onClick={() => setMode("value")}>Value</button>
          <button className={mode === "return" ? "on" : ""} onClick={() => setMode("return")}>Return %</button>
        </div>
      </div>
      <div className="chead">
        <div className="cval">{usd(val)}</div>
        <div className="cchg"><span className={chg >= 0 ? "up" : "down"}>{chg >= 0 ? "▲ +" : "▼ "}{usd(chg)} ({chgPct >= 0 ? "+" : ""}{chgPct.toFixed(2)}%)</span><span>{shown ? fmtT(shown.ts) : holdings ? "on the amount invested" : period === "Max" ? "since start" : `past ${period}`}</span></div>
      </div>
      {data.length < 2 ? (
        <div className="empty">The chart appears once the first position is open and a few data points are recorded.</div>
      ) : (
        <>
          <div className="chartbox">
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height: 300 }} onMouseMove={onMove} onMouseLeave={() => setHi(null)}>
              {[0, 0.25, 0.5, 0.75, 1].map((f) => (<line key={f} x1="0" x2={W} y1={f * LH} y2={f * LH} stroke="#242424" strokeWidth="1" strokeDasharray="2 5" vectorEffect="non-scaling-stroke" />))}
              <line x1="0" x2={W} y1={Y(ref)} y2={Y(ref)} stroke="#3a3a3a" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              {data.map((d, i) => { const h = (d.inv / maxInv) * (H - BTOP); return <rect key={i} x={X(i) - bw / 2} y={H - h} width={bw} height={Math.max(h, d.inv > 0 ? 1 : 0)} fill={hi === i ? "#f58a1f" : "#2a2a2a"} />; })}
              <polyline fill="none" stroke="#ffffff" strokeWidth="1.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" points={line} />
              {hi != null && <line x1={X(hi)} x2={X(hi)} y1="0" y2={H} stroke="#555" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
            </svg>
            {hi != null && data[hi] && (
              <>
                <div className="cdot" style={{ left: `${(X(hi) / W) * 100}%`, top: `${(Y(plotP(data[hi])) / H) * 100}%` }} />
                <div className="ctag" style={{ left: `${Math.min(88, Math.max(12, (X(hi) / W) * 100))}%` }}>
                  {mode === "value" ? usd(data[hi].v) : `${plotP(data[hi]).toFixed(2)}%`}<br /><span className="muted">Invested {usd(data[hi].inv)}</span>
                </div>
              </>
            )}
          </div>
          <div className="cfoot"><span>{fmtT(data[0].ts)}</span><span>{fmtT(data[data.length - 1].ts)}</span></div>
          <div className="legend" style={{ paddingTop: 8 }}><span><i style={{ background: "#fff" }} />{holdings ? "Current value of holdings" : "Portfolio value"}</span>{holdings && <span><i style={{ background: "#3a3a3a" }} />Cost line (what was invested)</span>}<span><i style={{ background: "#2a2a2a", border: "1px solid #444" }} />Capital invested (bars)</span></div>
        </>
      )}
      <div className="periods">
        <div className="seg">{PERIODS.map((p) => (<button key={p.k} className={p.k === period ? "on" : ""} onClick={() => { setPeriod(p.k); setHi(null); }}>{p.k}</button>))}</div>
      </div>
    </div>
  );
}
