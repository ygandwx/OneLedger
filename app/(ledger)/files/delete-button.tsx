"use client";

import { deleteFile, undoFileRenewal } from "./actions";

export function DeleteFile({ id, title }: { id: string; title: string }) {
  return <form action={deleteFile.bind(null, id)} onSubmit={e => {
    if (!window.confirm(`永久删除「${title}」？原件、发票信息和各期续期文件都会删除，无法在页面中恢复。`)) e.preventDefault();
  }}><button className="link danger-link">永久删除</button></form>;
}

export function UndoRenewal({ id, prior, hasFile }: { id: string; prior: string; hasFile: boolean }) {
  return <form action={undoFileRenewal} onSubmit={e => {
    if (!window.confirm("撤销最近一次续期，恢复上一期的日期？" + (hasFile ? "这次续期上传的文件会永久删除。" : ""))) e.preventDefault();
  }}><input type="hidden" name="id" value={id}/><input type="hidden" name="prior" value={prior}/><button className="link danger-link">撤销最近一次续期</button></form>;
}
