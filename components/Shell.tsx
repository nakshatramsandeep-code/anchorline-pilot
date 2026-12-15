"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

const FAMILY_NAMES = ["Iyer", "Subramaniam", "Krishnan", "Patel", "Nair", "Chettiar", "Reddy", "Gounder", "Menon", "Sharma", "Pillai", "Naidu", "Varma", "Joseph"];

const PAGES = [
  { href: "/anand", label: "Summary", who: "Mr Anand", key: "A" },
  { href: "/karthik", label: "Full detail", who: "Karthik", key: "K" },
  { href: "/family/1", label: "Family view", who: "Clients", key: "F" },
];

export function Nav() {
  const path = usePathname();
  return (
    <nav className="nav">
      <div className="cap">Views</div>
      {PAGES.map((p) => {
        const on = p.href.startsWith("/family") ? path.startsWith("/family") : path === p.href;
        return (
          <a key={p.href} href={p.href} className={on ? "on" : ""}>
            <span>{p.label}</span>
            <span className="k">{p.who}</span>
          </a>
        );
      })}
    </nav>
  );
}

export function Crumb() {
  const path = usePathname();
  const parts = path.split("/").filter(Boolean);
  let section = "OVERVIEW";
  if (parts[0] === "karthik") section = "FULL DETAIL";
  else if (parts[0] === "anand") section = "SUMMARY";
  else if (parts[0] === "family") section = `FAMILY / ${(FAMILY_NAMES[Number(parts[1]) - 1] ?? parts[1] ?? "").toUpperCase()}`;
  return (
    <div className="crumb">
      WORKSPACE / <b>{section}</b>
    </div>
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
      { label: "SUMMARY (MR ANAND)", href: "/anand" },
      { label: "FULL DETAIL (KARTHIK)", href: "/karthik" },
      { label: "TRADES", href: "/karthik#trades" },
      { label: "RULES IN FORCE", href: "/karthik#rules" },
      { label: "EMAILS", href: "/karthik#emails" },
      { label: "DAILY COST", href: "/karthik#cost" },
      ...FAMILY_NAMES.map((n, i) => ({ label: `FAMILY: ${n.toUpperCase()}`, href: `/family/${i + 1}` })),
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
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
      <input
        ref={ref}
        value={q}
        placeholder="CMD+K to search..."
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
