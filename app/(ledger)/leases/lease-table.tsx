"use client";
import { type ReactNode, useState } from "react";
import { usePaged } from "@/components/paging";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export type LeaseRow = { id: string; cells: ReactNode[]; parts?: { id: string; cells: ReactNode[] }[] };
const FIT = [3, 4, 5];
/** One row for each customer. Several leases are added up in it, and open out below. */
export function LeaseTable({ headers, rows, empty }: { headers: string[]; rows: LeaseRow[]; empty: string }) {
  const { start, end, foot, top } = usePaged(rows.length, { unit: "位用户" }), [open, setOpen] = useState<string[]>([]);
  const cells = (list: ReactNode[], more?: ReactNode) => list.map((cell, i) => <TableCell key={i} className={FIT.includes(i) ? "fit" : undefined} data-label={headers[i]}><div>{more && i === list.length - 1 ? <span className="row-actions">{more}{cell}</span> : cell}</div></TableCell>);
  return <><div ref={top}/><Table className="stack"><TableHeader><TableRow>{headers.map((h, i) => <TableHead key={h} className={FIT.includes(i) ? "fit" : undefined}>{h}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{rows.slice(start, end).flatMap(row => { const shown = open.includes(row.id); return [
      <TableRow key={row.id}>{cells(row.cells, row.parts && <button type="button" className="link" aria-expanded={shown} onClick={() => setOpen(old => shown ? old.filter(id => id !== row.id) : [...old, row.id])}>{shown ? "收起" : `展开 ${row.parts.length} 份`}</button>)}</TableRow>,
      ...(shown ? row.parts ?? [] : []).map(part => <TableRow key={part.id} className="part-row">{cells(part.cells)}</TableRow>)]; })}
    {!rows.length && <TableRow><TableCell colSpan={headers.length} className="empty">{empty}</TableCell></TableRow>}</TableBody></Table>{foot}</>;
}
