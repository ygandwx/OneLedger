"use client";
import { Fragment, type ReactNode, useMemo } from "react";
import { flexRender, getCoreRowModel, getPaginationRowModel, useReactTable, type ColumnDef } from "@tanstack/react-table";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

/** `numeric` lists the columns holding amounts, which align right. `details` go under each row, across its full width. */
export function DataTable({ headers, rows, numeric = [], empty = "暂无记录", pageSize = 20, details }: { headers: string[]; rows: ReactNode[][]; numeric?: number[]; empty?: string; pageSize?: number; details?: ReactNode[] }) {
  const columns = useMemo<ColumnDef<ReactNode[]>[]>(() => headers.map((header, i) => ({
    id: String(i), header, cell: ({row}) => row.original[i],
  })), [headers]);
  const table = useReactTable({ data: rows, columns, getCoreRowModel: getCoreRowModel(), getPaginationRowModel: getPaginationRowModel(), initialState: { pagination: {pageSize} } });
  const align = (id: string) => numeric.includes(Number(id)) ? "num" : undefined;
  return <><Table className="stack"><TableHeader>{table.getHeaderGroups().map(group => <TableRow key={group.id}>{group.headers.map(h => <TableHead key={h.id} className={align(h.column.id)}>{flexRender(h.column.columnDef.header,h.getContext())}</TableHead>)}</TableRow>)}</TableHeader>
    <TableBody>{table.getRowModel().rows.map(row => <Fragment key={row.id}><TableRow className={details && "has-details"}>{row.getVisibleCells().map(cell => <TableCell key={cell.id} className={align(cell.column.id)} data-label={headers[Number(cell.column.id)]}><div>{flexRender(cell.column.columnDef.cell,cell.getContext())}</div></TableCell>)}</TableRow>{details && <TableRow className="details-row"><TableCell colSpan={headers.length}><div>{details[row.index]}</div></TableCell></TableRow>}</Fragment>)}
    {!rows.length && <TableRow><TableCell colSpan={headers.length} className="empty">{empty}</TableCell></TableRow>}</TableBody></Table>
    {table.getPageCount()>1 && <div className="actions pager"><button className="secondary" disabled={!table.getCanPreviousPage()} onClick={()=>table.previousPage()}>上一页</button><span>{table.getState().pagination.pageIndex+1} / {table.getPageCount()}</span><button className="secondary" disabled={!table.getCanNextPage()} onClick={()=>table.nextPage()}>下一页</button></div>}</>;
}

export type RowGroup = { id: string; title: ReactNode; aside?: ReactNode; rows: { id: string; cells: ReactNode[] }[]; empty?: string };
export function GroupedTable({ headers, groups }: { headers: string[]; groups: RowGroup[] }) {
  return <Table className="stack"><TableHeader><TableRow>{headers.map(h => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
    {groups.map(group => <TableBody key={group.id}>
      <TableRow className="group-row"><TableCell colSpan={headers.length}><div><span>{group.title}</span>{group.aside}</div></TableCell></TableRow>
      {group.rows.map(row => <TableRow key={row.id}>{row.cells.map((cell, i) => <TableCell key={i} data-label={headers[i]}><div>{cell}</div></TableCell>)}</TableRow>)}
      {!group.rows.length && group.empty && <TableRow><TableCell colSpan={headers.length} className="muted note">{group.empty}</TableCell></TableRow>}
    </TableBody>)}</Table>;
}
