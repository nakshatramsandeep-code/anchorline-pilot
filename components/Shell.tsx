"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

const FAMILY_NAMES = ["Iyer", "Subramaniam", "Krishnan", "Patel", "Nair", "Chettiar", "Reddy", "Gounder", "Menon", "Sharma", "Pillai", "Naidu", "Varma", "Joseph"];

const I = {
  grid: <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></svg>,
  list: <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>,
  users: <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>,
  chart: <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18" /><path d="m7 15 4-5 3 3 5-7" /></svg>,
};

export function Rail() {
  const path = usePathname();
  const items = [
    { href: "/anand", label: "Summary", icon: I.grid, on: path === "/anand" },
    { href: "/karthik", label: "Full detail", icon: I.list, on: path === "/karthik" || path.startsWith("/trade") },
    { href: "/stocks", label: "Stocks", icon: I.chart, on: path.startsWith("/stock") },
    { href: "/family/1", label: "Family view", icon: I.users, on: path.startsWith("/family") },
  ];
  return (
    <aside className="rail">
      <div className="logo" aria-label="Anchorline Capital">📈</div>
      {items.map((i) => (
        <a key={i.href} href={i.href} className={`ico ${i.on ? "on" : ""}`} aria-label={i.label}>
          {i.icon}<span className="tip">{i.label}</span>
        </a>
      ))}
    </aside>
  );
}

export function CmdSearch({ tickers }: { tickers: string[] }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  const router = useRouter();

  const items = useMemo(() => {
    const base = [
      { label: "Summary (for Mr Anand)", href: "/anand" },
      { label: "Full detail (for Karthik)", href: "/karthik" },
      { label: "All stocks traded", href: "/stocks" },
      { label: "All trades", href: "/karthik#trades" },
      { label: "Rules in force", href: "/karthik#rules" },
      { label: "Emails", href: "/karthik#emails" },
      { label: "Daily running cost", href: "/karthik#cost" },
      ...tickers.map((t) => ({ label: `${t} stock chart`, href: `/stock/${t}` })),
      ...FAMILY_NAMES.map((n, i) => ({ label: `${n} family`, href: `/family/${i + 1}` })),
    ];
    const t = q.trim().toLowerCase();
    return (t ? base.filter((b) => b.label.toLowerCase().includes(t)) : base).slice(0, 8);
  }, [q, tickers]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); ref.current?.focus(); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const go = (href: string) => { setOpen(false); setQ(""); ref.current?.blur(); router.push(href); };

  return (
    <div className="search">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
      <input
        ref={ref} value={q} placeholder="Search…  Ctrl+K"
        onChange={(e) => { setQ(e.target.value); setSel(0); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
          else if (e.key === "Enter" && items[sel]) go(items[sel].href);
          else if (e.key === "Escape") { setOpen(false); ref.current?.blur(); }
        }}
      />
      {open && items.length > 0 && (
        <div className="results">
          {items.map((it, i) => (<a key={it.href + it.label} href={it.href} className={i === sel ? "sel" : ""} onMouseDown={(e) => { e.preventDefault(); go(it.href); }}>{it.label}</a>))}
        </div>
      )}
    </div>
  );
}
