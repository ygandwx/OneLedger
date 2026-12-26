import Markdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { noteBlocks } from "@/lib/notes";

/** Markdown inside a note. HTML is shown as text and pictures are left out, so a note never loads anything from elsewhere. */
function Marked({ children }: { children: string }) {
  return <Markdown remarkPlugins={[remarkGfm, remarkBreaks]} disallowedElements={["img"]}
    components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>{children}</Markdown>;
}

export function Notes({ children }: { children: string }) {
  const blocks = noteBlocks(children);
  return blocks.length ? <div className="notes">{blocks.map((block, i) => "facts" in block
    ? <dl key={i}>{block.facts.map(([name, value], j) => <div key={j}><dt><Marked>{name}</Marked></dt><dd><Marked>{value}</Marked></dd></div>)}</dl>
    : <Marked key={i}>{block.text}</Marked>)}</div> : null;
}
