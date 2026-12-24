"use client";

import Link from "next/link";
import { refundExpense, removeExpense } from "./actions";

export function ExpenseActions({ id, kind, files, filesHref, editable, refundable }: { id: string; files: number; filesHref: string; kind: string; editable: boolean; refundable: boolean }) {
  return <div className="row-actions">
    {editable && <Link href={`/expenses/${id}`}>编辑</Link>}
    <Link href={filesHref} scroll={false}>{files ? `附件（${files}）` : "附件"}</Link>
    <details className="menu"><summary>更多</summary><div>
    {refundable && <form action={refundExpense.bind(null, id)} onSubmit={e => {
      if (!window.confirm("全额退款将按今天生成独立的负数记录，同时冲减手续费。确认生成？")) e.preventDefault();
    }}><button className="link">全额退款</button></form>}
    <form action={removeExpense.bind(null, id)} onSubmit={e => {
      if (!window.confirm(`从收支列表和报表移除这笔${kind}？`)) e.preventDefault();
    }}><button className="link">移除</button></form>
    </div></details>
  </div>;
}
