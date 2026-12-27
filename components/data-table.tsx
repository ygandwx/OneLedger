"use client";
import { type ReactNode, useMemo } from "react";
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from "@tanstack/react-table";
import { usePaged } from "./paging";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

/** `numeric` lists the columns holding amounts, which align right, and `fit` those that stay on one line. Dates always do.
 *  `compact` leaves out the count below a short summary, and `whole` is for rows the server has already cut to one page. */
export function DataTable({ headers, rows, numeric = [], fit = [], empty = "暂无记录", pageSize, unit, compact, whole }: { headers: string[]; rows: ReactNode[][]; numeric?: number[]; fit?: number[]; empty?: string; pageSize?: number; unit?: string; compact?: boolean; whole?: boolean }) {
  const columns = useMemo<ColumnDef<ReactNode[]>[]>(() => headers.map((header, i) => ({
    id: String(i), header, cell: ({row}) => row.original[i],
  })), [headers]);
  const paged = usePaged(rows.length, { fallback: pageSize, unit, compact }), start = whole ? 0 : paged.start, end = whole ? rows.length : paged.end;
  const data = useMemo(() => rows.slice(start, end), [rows, start, end]);
  const table = useReactTable({ data, columns, getCoreRowModel: getCoreRowModel(), autoResetPageIndex: false });
  const align = (id: string, value?: ReactNode) => numeric.includes(Number(id)) ? "num" : fit.includes(Number(id)) || (typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value)) ? "fit" : undefined;
  return <><div ref={paged.top}/><Table className="stack"><TableHeader>{table.getHeaderGroups().map(group => <TableRow key={group.id}>{group.headers.map(h => <TableHead key={h.id} className={align(h.column.id)}>{flexRender(h.column.columnDef.header,h.getContext())}</TableHead>)}</TableRow>)}</TableHeader>
    <TableBody>{table.getRowModel().rows.map(row => <TableRow key={start + row.index}>{row.getVisibleCells().map(cell => <TableCell key={cell.id} className={align(cell.column.id, row.original[Number(cell.column.id)])} data-label={headers[Number(cell.column.id)]}><div>{flexRender(cell.column.columnDef.cell,cell.getContext())}</div></TableCell>)}</TableRow>)}
    {!rows.length && <TableRow><TableCell colSpan={headers.length} className="empty">{empty}</TableCell></TableRow>}</TableBody></Table>
    {!whole && paged.foot}</>;
}

export type RowGroup = { id: string; title: ReactNode; aside?: ReactNode; rows: { id: string; cells: ReactNode[] }[]; empty?: string };
export function GroupedTable({ headers, groups, unit }: { headers: string[]; groups: RowGroup[]; unit?: string }) {
  const { start, end, foot, top } = usePaged(groups.reduce((sum, g) => sum + g.rows.length, 0), { unit });
  // A group without rows is shown with the rows it stands next to.
  let before = 0;
  const parts = groups.flatMap(group => { const from = before; before += group.rows.length; const rows = group.rows.slice(Math.max(0, start - from), Math.max(0, end - from)); return rows.length || (!group.rows.length && from >= start && (from < end || from === end && end === groups.reduce((sum, g) => sum + g.rows.length, 0))) ? [{ ...group, shown: rows }] : []; });
  return <><div ref={top}/><Table className="stack"><TableHeader><TableRow>{headers.map(h => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
    {parts.map(group => <TableBody key={group.id}>
      <TableRow className="group-row"><TableCell colSpan={headers.length}><div><span>{group.title}</span>{group.aside}</div></TableCell></TableRow>
      {group.shown.map(row => <TableRow key={row.id}>{row.cells.map((cell, i) => <TableCell key={i} data-label={headers[i]}><div>{cell}</div></TableCell>)}</TableRow>)}
      {!group.rows.length && group.empty && <TableRow><TableCell colSpan={headers.length} className="muted note">{group.empty}</TableCell></TableRow>}
    </TableBody>)}</Table>{foot}</>;
}
