"use client";
import { Children, useState, type ReactNode } from "react";

// Long lists are shown a few rows at a time with Prev / Next, instead of one tall scrolling block.
// The page the reader is on survives the 5-second live refresh because this component stays mounted.
function usePager(count: number, size: number) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(count / size));
  const p = Math.min(page, pages - 1);
  return { p, pages, from: p * size, to: p * size + size, prev: () => setPage(Math.max(0, p - 1)), next: () => setPage(Math.min(pages - 1, p + 1)) };
}

function Pager({ pg, count, size }: { pg: ReturnType<typeof usePager>; count: number; size: number }) {
  if (pg.pages <= 1) return null;
  return (
    <div className="pager">
      <span>{pg.from + 1}-{Math.min(count, pg.from + size)} of {count}</span>
      <span className="pager-nav">
        <button type="button" onClick={pg.prev} disabled={pg.p === 0}>Prev</button>
        <span>Page {pg.p + 1} / {pg.pages}</span>
        <button type="button" onClick={pg.next} disabled={pg.p >= pg.pages - 1}>Next</button>
      </span>
    </div>
  );
}

export function PagedTable({ head, children, size = 6 }: { head: ReactNode; children: ReactNode; size?: number }) {
  const rows = Children.toArray(children);
  // A lone "nothing yet" row is not data: do not count it as a page.
  const pg = usePager(rows.length, size);
  return (
    <>
      <div className="tw"><table><thead>{head}</thead><tbody>{rows.slice(pg.from, pg.to)}</tbody></table></div>
      <Pager pg={pg} count={rows.length} size={size} />
    </>
  );
}

export function PagedList({ children, size = 6 }: { children: ReactNode; size?: number }) {
  const rows = Children.toArray(children);
  const pg = usePager(rows.length, size);
  return (
    <>
      <ul className="list">{rows.slice(pg.from, pg.to)}</ul>
      <Pager pg={pg} count={rows.length} size={size} />
    </>
  );
}
