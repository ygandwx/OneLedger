"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, Fragment, type KeyboardEvent, type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import { filterText, rangeProblem } from "@/lib/filters";

type Field = HTMLInputElement | HTMLSelectElement;
const TYPING = 400, DATE = 700;

/**
 * Filters over a list that apply as soon as they change: a choice at once, typing after a short pause.
 * While an input method is still choosing characters, such as pinyin, nothing is applied.
 * `derived` is for forms whose other fields follow from the choice, such as the dates of a report period; they are redrawn after each choice.
 */
export function FilterForm({ children, className, derived }: { children: ReactNode; className?: string; derived?: boolean }) {
  const pathname = usePathname(), query = useSearchParams(), router = useRouter(), form = useRef<HTMLFormElement>(null);
  const [busy, start] = useTransition(), [version, setVersion] = useState(0), [problem, setProblem] = useState("");
  const current = filterText(query), sent = useRef(current), timer = useRef<ReturnType<typeof setTimeout>>(undefined), focus = useRef<{ name: string; value: string } | null>(null), touched = useRef(false), composing = useRef(false), drawn = useRef(children);

  function apply(field?: Field) {
    clearTimeout(timer.current);
    if (!form.current || composing.current) return;
    const data = [...new FormData(form.current)].filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== "");
    const wrong = rangeProblem(data);
    setProblem(wrong);
    // A half-typed date or an emptied required one waits for the rest.
    if (wrong || !form.current.checkValidity() || data.some(([name, value]) => form.current?.querySelector(`input[type=date][name="${name}"]`) && value.startsWith("0"))) return;
    const next = new URLSearchParams(data), text = filterText(next);
    if (text === sent.current) return;
    sent.current = text;
    const typing = field?.type === "search" || field?.type === "text", to = pathname + (next.size ? "?" + next : "");
    if (derived) touched.current = false;
    start(() => { if (typing) router.replace(to, { scroll: false }); else router.push(to, { scroll: false }); });
  }
  function change(event: FormEvent<HTMLFormElement>) {
    const field = event.target as Field;
    if (!field.name || composing.current || (event.nativeEvent as InputEvent).isComposing) return;
    if (derived && (field.name === "start" || field.name === "end")) { const period = form.current?.elements.namedItem("period"); if (period instanceof HTMLSelectElement) period.value = "自定义"; }
    clearTimeout(timer.current);
    touched.current = true;
    const wait = field.type === "date" ? DATE : field.type === "search" || field.type === "text" ? TYPING : 0;
    if (wait) timer.current = setTimeout(() => apply(field), wait); else apply(field);
  }

  /** Draws the fields again from what the server sent, keeping the cursor in the same one. */
  function redraw() {
    // A field replaced halfway through composing never reports its end.
    composing.current = false;
    const at = document.activeElement;
    focus.current = form.current?.contains(at) && (at instanceof HTMLInputElement || at instanceof HTMLSelectElement) ? { name: at.name, value: at.type === "checkbox" ? at.value : "" } : null;
    setVersion(v => v + 1);
  }
  // The fields keep what is typed in them. They start again when the address changes some other way: a tab, 清空条件 or the back button.
  useEffect(() => {
    if (busy || current === sent.current) return;
    clearTimeout(timer.current); sent.current = current; touched.current = false; setProblem(""); redraw();
  }, [current, busy]);
  // The new fields can arrive after the address has changed.
  useEffect(() => {
    if (drawn.current === children) return;
    drawn.current = children;
    if (!touched.current) redraw();
  }, [children]);
  useEffect(() => {
    const at = focus.current; focus.current = null;
    if (at && form.current) [...form.current.elements].find((el): el is HTMLInputElement => "name" in el && el.name === at.name && (!at.value || (el as HTMLInputElement).value === at.value))?.focus({ preventScroll: true });
  }, [version]);
  useEffect(() => () => clearTimeout(timer.current), []);

  return <form ref={form} className={className} data-filter aria-busy={busy || undefined} onChange={change} onSubmit={event => { event.preventDefault(); apply(); }}
    onCompositionStart={() => { composing.current = true; touched.current = true; clearTimeout(timer.current); }}
    onCompositionEnd={event => { composing.current = false; const field = event.target as unknown as Field; clearTimeout(timer.current); timer.current = setTimeout(() => apply(field), TYPING); }}
    onKeyDown={(event: KeyboardEvent) => { if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.type !== "checkbox" && !event.nativeEvent.isComposing) { event.preventDefault(); apply(event.target); } }}>
    <Fragment key={version}>{children}</Fragment>{problem && <p className="filter-problem" role="status">{problem}</p>}</form>;
}
