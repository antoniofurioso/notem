/** Split raw file text into a verbatim YAML frontmatter block and the Markdown body. */
export function splitFrontmatter(raw: string): { frontmatter: string; body: string } {
  const m = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/.exec(raw);
  if (!m) return { frontmatter: "", body: raw };
  return { frontmatter: m[0], body: raw.slice(m[0].length) };
}

/** Inverse of splitFrontmatter. Keeps the frontmatter byte-for-byte. */
export function joinFrontmatter(frontmatter: string, body: string): string {
  return frontmatter + body;
}

/** Properties shown in the collapsible block (display only; the raw text is never rewritten). */
export function frontmatterLines(frontmatter: string): string[] {
  return frontmatter
    .replace(/^---[ \t]*\r?\n/, "")
    .replace(/\r?\n---[ \t]*(\r?\n)?$/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "");
}

/**
 * Serialized editor body -> text to write. Keeps the original's trailing
 * newline convention so a light edit doesn't churn the end of the file.
 */
export function finalizeBody(serialized: string, originalBody: string): string {
  const body = tidy(serialized).replace(/\n+$/, "");
  if (body === "") return "";
  // New/empty notes get a single trailing newline; otherwise mirror the original.
  const trailing = originalBody.trim() === "" ? "\n" : (/(\r?\n)*$/.exec(originalBody)?.[0] ?? "");
  return body + trailing;
}

/**
 * Empty editor paragraphs serialize as `&nbsp;` lines; Markdown has no empty
 * paragraphs, so drop them and collapse runs of blank lines. Fenced code is untouched.
 */
export function tidy(md: string): string {
  return md
    .split(/(^```[\s\S]*?^```[ \t]*$)/m)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/^(?:&nbsp;|\u00a0)[ \t]*$/gm, "")
            .replace(/\n{3,}/g, "\n\n"),
    )
    .join("")
    .replace(/^\n+/, "");
}
