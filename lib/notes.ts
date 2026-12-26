export type NoteBlock = { facts: [string, string][] } | { text: string };

/** "名称: 内容". Markdown markers and web addresses are not names. */
function readFact(line: string): [string, string] | null {
  const match = /^\s*([^:：]{1,60})[:：](?!\/\/)\s*(\S.*)$/.exec(line);
  return match && !/^([-*+>#|`~[!]|\d+[.)]\s)/.test(match[1]) ? [match[1].trim(), match[2].trim()] : null;
}

/** Paragraphs made only of such lines become aligned entries. Everything else is left to Markdown. */
export function noteBlocks(notes: string): NoteBlock[] {
  const source = notes.replace(/\r\n?/g, "\n").trim();
  if (!source) return [];
  // A fence may contain blank lines, so its text cannot be split safely.
  if (/^\s*(```|~~~)/m.test(source)) return [{ text: source }];
  const blocks: NoteBlock[] = [];
  for (const paragraph of source.split(/\n[ \t]*\n+/)) {
    const lines = paragraph.split("\n"), facts = lines.map(readFact), last = blocks.at(-1);
    if (lines.length > 1 && facts.every(fact => fact !== null)) blocks.push({ facts });
    else if (last && "text" in last) last.text += "\n\n" + paragraph;
    else blocks.push({ text: paragraph });
  }
  return blocks;
}

/** One line without markup, for lists that use the note as a title. */
export function noteTitle(notes: string) {
  const line = notes.split(/\r?\n/).map(text => text.replace(/^\s*(#{1,6}|[-*+>]|\d+[.)])\s+/, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|~~|`)/g, "").trim()).find(Boolean) ?? "";
  return line.length > 60 ? line.slice(0, 60) + "…" : line;
}
