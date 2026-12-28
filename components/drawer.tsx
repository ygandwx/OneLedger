"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { CompactLists } from "./paging";

/** A side panel over the list it belongs to. The address holds its state, so closing it is a plain link. */
export function Drawer({ title, description, closeHref, wide, children }: { wide?: boolean; title: string; description?: string; closeHref: string; children: ReactNode }) {
  const router = useRouter();
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    const panel = body.current;
    (panel?.querySelector<HTMLElement>("[data-autofocus]") ?? panel)?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") return router.push(closeHref, { scroll: false });
    if (event.key !== "Tab" || !body.current) return;
    const items = [...body.current.querySelectorAll<HTMLElement>("a[href],button,input:not([type=hidden]),select,textarea,summary")]
      .filter(e => !e.matches(":disabled") && e.offsetParent !== null);
    const first = items[0], last = items.at(-1);
    if (event.shiftKey && (document.activeElement === first || document.activeElement === body.current)) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
  return <div className="drawer" onKeyDown={onKeyDown}>
    <Link className="drawer-shade" href={closeHref} scroll={false} aria-label="关闭" tabIndex={-1} />
    <div className={"drawer-body" + (wide ? " roomy" : "")} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={body}>
      <header><div><h2>{title}</h2>{description && <p>{description}</p>}</div>
        <Link className="btn secondary" href={closeHref} scroll={false}>关闭</Link></header>
      <div className="drawer-content"><CompactLists>{children}</CompactLists></div>
    </div>
  </div>;
}
