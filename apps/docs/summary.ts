const PROSE_BLOCK = /^[^#`|>\-*\d<]/;

const toPlainText = (markdown: string) =>
  markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`]/g, "")
    .replace(/\s+/g, " ")
    .trim();

export function summarizeUserDoc(body: string) {
  const blocks = body.split(/\n\s*\n/).map((block) => block.trim());
  const heading = blocks.find((block) => block.startsWith("# ")) ?? "";
  const lede = blocks.find((block) => PROSE_BLOCK.test(block)) ?? "";
  return {
    title: heading.slice(2).trim(),
    lede: lede.replace(/\s+/g, " "),
    description: toPlainText(lede),
  };
}
