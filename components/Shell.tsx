"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

const FAMILY_NAMES = ["Iyer", "Subramaniam", "Krishnan", "Patel", "Nair", "Chettiar", "Reddy", "Gounder", "Menon", "Sharma", "Pillai", "Naidu", "Varma", "Joseph"];

const PAGES = [
  { href: "/anand", label: "Summary" },
  { href: "/karthik", label: "Full detail" },
  { href: "/family/1", label: "Family view" },
];

export function Nav() {
  const path = usePathname();
  return (
    <nav className="tabs">
      {PAGES.map((p) => {
        const on = p.href.startsWith("/family") ? path.startsWith("/family") : path === p.href;
        return <a key={p.href} href={p.href} className={on ? "on" : ""}>{p.label}</a>;
      })}
    </nav>
  );
}

export function CmdSearch() {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  const router = useRouter();

  const items = useMemo(() => {
    const base = [
      { label: "Summary (for Mr Anand)", href: "/anand" },
      { label: "Full detail (for Karthik)", href: "/karthik" },
      { label: "All trades", href: "/karthik#trades" },
      { label: "Rules in force", href: "/karthik#rules" },
      { label: "Emails", href: "/karthik#emails" },
      { label: "Daily running cost", href: "/karthik#cost" },
      ...FAMILY_NAMES.map((n, i) => ({ label: `${n} family`, href: `/family/${i + 1}` })),
    ];
    const t = q.trim().toLowerCase();
    return (t ? base.filter((b) => b.label.toLowerCase().includes(t)) : base).slice(0, 8);
  }, [q]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); ref.current?.focus(); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const go = (href: string) => { setOpen(false); setQ(""); ref.current?.blur(); router.push(href); };

  return (
    <div className="search">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
      <input
        ref={ref}
        value={q}
        placeholder="Search views, families, trades…  (Ctrl+K)"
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
          {items.map((it, i) => (
            <a key={it.href + it.label} href={it.href} className={i === sel ? "sel" : ""} onMouseDown={(e) => { e.preventDefault(); go(it.href); }}>{it.label}</a>
          ))}
        </div>
      )}
    </div>
  );
}
