"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FOLD_COOKIE } from "@/lib/fold";

/** Folds or opens every company on the page at once, and keeps the choice for the next visit. One opened by hand stays as it is until then. */
export function FoldAll({ folded, target }: { folded: boolean; target: string }) {
  const router = useRouter(), [open, setOpen] = useState(!folded);
  useEffect(() => {
    const read = () => setOpen([...document.querySelectorAll<HTMLDetailsElement>(target)].some(d => d.open));
    const heard = (event: Event) => { if ((event.target as Element).matches?.(target)) read(); };
    read();
    document.addEventListener("toggle", heard, true);
    return () => document.removeEventListener("toggle", heard, true);
  }, [target]);
  return <button type="button" className="btn secondary" onClick={() => {
    document.querySelectorAll<HTMLDetailsElement>(target).forEach(d => { d.open = !open; });
    document.cookie = `${FOLD_COOKIE}=${open ? 1 : 0}; path=/; max-age=31536000; samesite=lax`;
    setOpen(!open);
    router.refresh();
  }}>{open ? "全部折叠" : "全部展开"}</button>;
}
