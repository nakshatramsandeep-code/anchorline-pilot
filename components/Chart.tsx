"use client";
import { useMemo, useRef, useState } from "react";

type P = { ts: string; v: number };
const PERIODS: { k: string; ms: number | null }[] = [
  { k: "1H", ms: 3600e3 }, { k: "1D", ms: 24 * 3600e3 }, { k: "3D", ms: 3 * 24 * 3600e3 }, { k: "ALL", ms: null },
];

const fmtAxis = (v: number) => (Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(2) + "M" : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(2) + "K" : v.toFixed(0));
const fmtFull = (v: number) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtT = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) + " IST";

export default function Chart({ series, base = 100000, scale = 1 }: { series: P[]; base?: number; scale?: number }) {
  const [period, setPeriod] = useState("ALL");
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const data = useMemo(() => {
    const p = PERIODS.find((x) => x.k === period)!;
    const pts = series.map((s) => ({ ts: s.ts, v: s.v * scale }));
    const ms = p.ms;
    if (!ms || !pts.length) return pts;
    const end = new Date(pts[pts.length - 1].ts).getTime();
    const cut = pts.filter((s) => new Date(s.ts).getTime() >= end - ms);
    return cut.length >= 2 ? cut : pts.slice(-2);
  }, [series, period, scale]);

  const b = base * scale;
  const W = 1000, H = 300;
  const vals = data.map((d) => d.v);
  const lo0 = Math.min(...vals, b), hi0 = Math.max(...vals, b);
  const span = hi0 - lo0 || b * 0.004;
  const lo = lo0 - span * 0.15, hi = hi0 + span * 0.15;
  const X = (i: number) => (data.length < 2 ? 0 : (i / (data.length - 1)) * W);
  const Y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + (hi - lo) * f);

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (data.length < 2) return;
    const r = e.currentTarget.getBoundingClientRect();
    const fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const i = Math.round(fx * (data.length - 1));
    setHover({ i, x: fx * r.width, y: ((Y(data[i].v)) / H) * r.height });
  };

  return (
    <div>
      <div className="phead">
        <span className="cap">Portfolio value</span>
        <div className="periods">
          {PERIODS.map((p) => (
            <button key={p.k} className={`btn ${p.k === period ? "on" : ""}`} onClick={() => setPeriod(p.k)}>{p.k}</button>
          ))}
        </div>
      </div>
      <div className="pbody" style={{ paddingBottom: 30 }}>
        {data.length < 2 ? (
          <div className="empty">AWAITING DATA POINTS. THE LINE APPEARS ONCE THE SYSTEM HAS RECORDED A FEW SNAPSHOTS.</div>
        ) : (
          <div className="chartbox" ref={box}>
            {ticks.map((t, i) => (
              <span key={i} className="ylab" style={{ top: `${(Y(t) / H) * 100}%` }}>{fmtAxis(t)}</span>
            ))}
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
              {ticks.map((t, i) => (
                <line key={i} x1="0" x2={W} y1={Y(t)} y2={Y(t)} stroke="#1c1c1c" strokeWidth="1" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
              ))}
              <line x1="0" x2={W} y1={Y(b)} y2={Y(b)} stroke="#333333" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <polyline fill="none" stroke="#ffffff" strokeWidth="1.5" strokeLinejoin="miter" vectorEffect="non-scaling-stroke" shapeRendering="crispEdges"
                points={data.map((d, i) => `${X(i).toFixed(2)},${Y(d.v).toFixed(2)}`).join(" ")} />
              {hover && (
                <>
                  <line x1={X(hover.i)} x2={X(hover.i)} y1="0" y2={H} stroke="#666666" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
                  <line x1="0" x2={W} y1={Y(data[hover.i].v)} y2={Y(data[hover.i].v)} stroke="#666666" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
                </>
              )}
            </svg>
            {hover && (
              <div className="tag" style={{ left: 52 + hover.x, top: hover.y }}>
                {fmtFull(data[hover.i].v)} · {fmtT(data[hover.i].ts)}
              </div>
            )}
            <span className="xlab" style={{ left: 52 }}>{fmtT(data[0].ts)}</span>
            <span className="xlab" style={{ right: 0 }}>{fmtT(data[data.length - 1].ts)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
