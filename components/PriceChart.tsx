"use client";
import { useMemo, useState } from "react";

export type B = { t: string; o: number; h: number; l: number; c: number; v: number };
export type Marker = { t: string; price: number; label: string; kind: "entry" | "exit" | "news" };
export type Level = { price: number; label: string };

const usd = (v: number) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ist = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true }).format(new Date(iso)) + " IST";
const etDate = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(iso));
const compact = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(n));

export default function PriceChart({ bars, markers = [], levels = [], ranges = false, height = 340 }: { bars: B[]; markers?: Marker[]; levels?: Level[]; ranges?: boolean; height?: number }) {
  const [range, setRange] = useState("All");
  const [hi, setHi] = useState<number | null>(null);

  const data = useMemo(() => {
    if (!ranges || range === "All") return bars;
    const days = [...new Set(bars.map((b) => etDate(b.t)))];
    const n = range === "1D" ? 1 : 3;
    const keep = new Set(days.slice(-n));
    return bars.filter((b) => keep.has(etDate(b.t)));
  }, [bars, range, ranges]);

  const W = 1000, H = 300, PH = 228, VT = 246;
  const idxFor = (iso: string) => {
    if (!data.length) return -1;
    const t = new Date(iso).getTime();
    if (t < new Date(data[0].t).getTime() - 3600e3 || t > new Date(data[data.length - 1].t).getTime() + 3600e3) return -1;
    let best = 0, bd = Infinity;
    for (let i = 0; i < data.length; i++) { const d = Math.abs(new Date(data[i].t).getTime() - t); if (d < bd) { bd = d; best = i; } }
    return best;
  };
  const mk = markers.map((m) => ({ ...m, i: idxFor(m.t) })).filter((m) => m.i >= 0);

  const prices = [...data.flatMap((d) => [d.h, d.l]), ...mk.map((m) => m.price), ...levels.map((l) => l.price)];
  const lo0 = Math.min(...prices), hi0 = Math.max(...prices);
  const pad = (hi0 - lo0 || hi0 * 0.01) * 0.12;
  const lo = lo0 - pad, top = hi0 + pad;
  const X = (i: number) => (data.length < 2 ? W / 2 : (i / (data.length - 1)) * W);
  const Y = (v: number) => PH - ((v - lo) / (top - lo)) * PH;
  const maxV = Math.max(...data.map((d) => d.v), 1);
  const bw = data.length ? Math.max(1.5, (W / data.length) * 0.7) : 2;
  const line = data.map((d, i) => `${X(i).toFixed(2)},${Y(d.c).toFixed(2)}`).join(" ");
  const seps = data.map((d, i) => (i > 0 && etDate(d.t) !== etDate(data[i - 1].t) ? i : -1)).filter((i) => i >= 0);

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (data.length < 2) return;
    const r = e.currentTarget.getBoundingClientRect();
    setHi(Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (data.length - 1)));
  };

  if (data.length < 2) return <div className="empty">No price data available for this window yet (market data appears once the stock has traded in the period).</div>;

  const cur = hi != null ? data[hi] : null;
  return (
    <div>
      <div className="chartbox" style={{ marginTop: 6 }}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height }} onMouseMove={onMove} onMouseLeave={() => setHi(null)}>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (<line key={f} x1="0" x2={W} y1={f * PH} y2={f * PH} stroke="#242424" strokeWidth="1" strokeDasharray="2 5" vectorEffect="non-scaling-stroke" />))}
          {seps.map((i) => (<line key={i} x1={X(i)} x2={X(i)} y1="0" y2={H} stroke="#2e2e2e" strokeWidth="1" vectorEffect="non-scaling-stroke" />))}
          {data.map((d, i) => { const h = (d.v / maxV) * (H - VT); return <rect key={i} x={X(i) - bw / 2} y={H - h} width={bw} height={Math.max(h, 1)} fill={hi === i ? "#f58a1f" : "#2a2a2a"} />; })}
          <polyline fill="none" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" points={line} />
          {hi != null && <line x1={X(hi)} x2={X(hi)} y1="0" y2={H} stroke="#555" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
        </svg>
        {levels.map((l) => (<div key={l.label} className="lvl" style={{ top: `${(Y(l.price) / H) * height}px` }}><span>{l.label} {usd(l.price)}</span></div>))}
        {mk.map((m, k) => (
          <div key={k} className={`mk ${m.kind}`} style={{ left: `${(X(m.i) / W) * 100}%`, top: `${(Y(m.price) / H) * height}px` }}><i /><span>{m.label}</span></div>
        ))}
        {cur && hi != null && (
          <>
            <div className="cdot" style={{ left: `${(X(hi) / W) * 100}%`, top: `${(Y(cur.c) / H) * height}px` }} />
            <div className="ctag" style={{ left: `${Math.min(86, Math.max(14, (X(hi) / W) * 100))}%`, top: -6 }}>
              {ist(cur.t)}<br />O {usd(cur.o)} H {usd(cur.h)} L {usd(cur.l)} C {usd(cur.c)}<br /><span className="muted">Vol {compact(cur.v)}</span>
            </div>
          </>
        )}
      </div>
      <div className="cfoot"><span>{ist(data[0].t)}</span><span>{ist(data[data.length - 1].t)}</span></div>
      <div className="legend" style={{ paddingTop: 8 }}>
        <span><i style={{ background: "#fff" }} />Close price</span>
        <span><i style={{ background: "#2a2a2a", border: "1px solid #444" }} />Volume (IEX)</span>
        {markers.some((m) => m.kind === "entry") && <span><i style={{ background: "#f58a1f" }} />Buy</span>}
        {markers.some((m) => m.kind === "exit") && <span><i style={{ background: "#fff" }} />Sell</span>}
        {markers.some((m) => m.kind === "news") && <span><i style={{ background: "#7aa2ff", borderRadius: 2 }} />News published</span>}
      </div>
      {ranges && (
        <div className="periods">
          <div className="seg">{["1D", "3D", "All"].map((k) => (<button key={k} className={k === range ? "on" : ""} onClick={() => { setRange(k); setHi(null); }}>{k}</button>))}</div>
        </div>
      )}
    </div>
  );
}
