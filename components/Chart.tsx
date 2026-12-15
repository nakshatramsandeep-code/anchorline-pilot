"use client";
import { useId, useMemo, useState } from "react";

type P = { ts: string; v: number };
const PERIODS: { k: string; ms: number | null }[] = [
  { k: "1H", ms: 3600e3 }, { k: "1D", ms: 24 * 3600e3 }, { k: "3D", ms: 3 * 24 * 3600e3 }, { k: "All", ms: null },
];
const usd = (v: number) => (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtT = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true }).format(new Date(iso)) + " IST";

export default function Chart({ series, base = 100000, scale = 1, title = "Portfolio value" }: { series: P[]; base?: number; scale?: number; title?: string }) {
  const [period, setPeriod] = useState("All");
  const [hi, setHi] = useState<number | null>(null);
  const gid = useId().replace(/:/g, "");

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
  const W = 1000, H = 280;
  const cur = data.length ? data[data.length - 1].v : b;
  const shown = hi != null && data[hi] ? data[hi] : null;
  const val = shown ? shown.v : cur;
  const from = period === "All" ? b : data.length ? data[0].v : b;
  const chg = val - from, chgPct = from ? (chg / from) * 100 : 0;
  const up = chg >= 0;
  const color = up ? "#00b386" : "#eb5b3c";

  const vals = data.map((d) => d.v);
  const lo0 = Math.min(...vals, from), hi0 = Math.max(...vals, from);
  const span = hi0 - lo0 || b * 0.004;
  const lo = lo0 - span * 0.2, top = hi0 + span * 0.2;
  const X = (i: number) => (data.length < 2 ? 0 : (i / (data.length - 1)) * W);
  const Y = (v: number) => H - ((v - lo) / (top - lo)) * H;
  const line = data.map((d, i) => `${X(i).toFixed(2)},${Y(d.v).toFixed(2)}`).join(" ");

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (data.length < 2) return;
    const r = e.currentTarget.getBoundingClientRect();
    const fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    setHi(Math.round(fx * (data.length - 1)));
  };

  return (
    <div>
      <div className="phead" style={{ paddingBottom: 0 }}><span className="cap">{title}</span></div>
      <div className="chead">
        <div className="cval">{usd(val)}</div>
        <div className="cchg" style={{ color }}>
          {chg >= 0 ? "+" : ""}{usd(chg)} ({chgPct >= 0 ? "+" : ""}{chgPct.toFixed(2)}%)
          <span>{shown ? fmtT(shown.ts) : period === "All" ? "since start" : `past ${period}`}</span>
        </div>
      </div>
      {data.length < 2 ? (
        <div className="empty">The chart appears once the system has recorded a few data points.</div>
      ) : (
        <>
          <div className="chartbox">
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onMouseMove={onMove} onMouseLeave={() => setHi(null)}>
              <defs>
                <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity="0.16" />
                  <stop offset="100%" stopColor={color} stopOpacity="0" />
                </linearGradient>
              </defs>
              <line x1="0" x2={W} y1={Y(from)} y2={Y(from)} stroke="#dcdce4" strokeWidth="1" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
              <polygon points={`0,${H} ${line} ${W},${H}`} fill={`url(#${gid})`} />
              <polyline fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" points={line} />
              {hi != null && <line x1={X(hi)} x2={X(hi)} y1="0" y2={H} stroke="#b5b7c3" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
            </svg>
            {hi != null && data[hi] && (
              <>
                <div className="cdot" style={{ left: `${(X(hi) / W) * 100}%`, top: `${(Y(data[hi].v) / H) * 100}%`, borderColor: color }} />
                <div className="ctag" style={{ left: `${Math.min(88, Math.max(12, (X(hi) / W) * 100))}%` }}>{fmtT(data[hi].ts)}</div>
              </>
            )}
          </div>
          <div className="cfoot"><span>{fmtT(data[0].ts)}</span><span>{fmtT(data[data.length - 1].ts)}</span></div>
        </>
      )}
      <div className="periods">
        {PERIODS.map((p) => (
          <button key={p.k} className={`btn ${p.k === period ? "on" : ""}`} onClick={() => { setPeriod(p.k); setHi(null); }}>{p.k}</button>
        ))}
      </div>
    </div>
  );
}
