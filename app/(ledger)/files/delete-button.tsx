"use client";

import { deleteFile } from "./actions";

export function DeleteFile({ id, title }: { id: string; title: string }) {
  return <form action={deleteFile.bind(null, id)} onSubmit={e => {
    if (!window.confirm(`永久删除「${title}」？原件和发票信息都会删除，无法在页面中恢复。`)) e.preventDefault();
  }}><button className="link danger-link">永久删除</button></form>;
}
