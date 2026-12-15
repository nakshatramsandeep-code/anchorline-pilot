"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

// Re-reads the page's server data every few seconds so prices, positions and values stay live. Pauses while the tab is hidden.
export default function AutoRefresh({ everyMs = 5000 }: { everyMs?: number }) {
  const router = useRouter();
  const [at, setAt] = useState<string>("");
  useEffect(() => {
    const stamp = () => setAt(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date()));
    stamp();
    const tick = () => { if (document.visibilityState === "visible") { router.refresh(); stamp(); } };
    const id = setInterval(tick, everyMs);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [router, everyMs]);
  return <div className="live"><span className="dot" /> Live{at ? ` · ${at} IST` : ""}</div>;
}
