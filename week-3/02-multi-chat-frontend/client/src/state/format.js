/** Splits model text into text and fenced-code parts (pure; React renders them as text nodes). */
export function splitCodeBlocks(text) {
  const parts = [];
  const fence = /```[\w+-]*\n?([\s\S]*?)```/g;
  let last = 0;
  let match;
  while ((match = fence.exec(text)) !== null) {
    const before = text.slice(last, match.index).trim();
    if (before) parts.push({ type: "text", text: before });
    parts.push({ type: "code", text: match[1].replace(/\n$/, "") });
    last = match.index + match[0].length;
  }
  const rest = text.slice(last).trim();
  if (rest) parts.push({ type: "text", text: rest });
  return parts.length ? parts : [{ type: "text", text: "" }];
}
