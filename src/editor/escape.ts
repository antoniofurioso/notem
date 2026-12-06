import { MarkdownManager } from "@tiptap/markdown";

/**
 * Minimal Markdown escaping for plain text.
 *
 * @tiptap/markdown escapes every `[ ] _ * ~` and HTML-encodes `& < >`, which
 * would turn `[[wikilinks]]`, `> [!note]` callouts and `snake_case` in an
 * Obsidian vault into `\[\[...\]\]`, `\[!note\]`, `snake\_case`. We only
 * escape what would really change meaning when the text is parsed again.
 */
export function minimalEscape(text: string): string {
  return (
    text
      // backslash before punctuation would itself be an escape
      .replace(/\\(?=[!-/:-@[-`{-~])/g, "\\\\")
      .replace(/`/g, "\\`")
      // `*` with whitespace on both sides can't open/close emphasis (but at line start it's a bullet)
      .replace(/\*/g, (m, i: number, str: string) => (i > 0 && str[i - 1] !== "\n" && /\s/.test(str[i - 1]) && /\s/.test(str[i + 1] ?? " ") ? m : "\\*"))
      // `_` only matters at a word boundary (intraword `_` is literal in CommonMark)
      .replace(/(^|[^\p{L}\p{N}])_|_(?=[^\p{L}\p{N}]|$)/gu, (m) => m.replace("_", "\\_"))
      .replace(/~~/g, "\\~\\~")
      // `[text](` would become a link
      .replace(/\]\(/g, "\\](")
      // things that would parse as entities / HTML (`&` first so `&lt;` isn't re-encoded)
      .replace(/&(?=#?\w+;)/g, "&amp;")
      .replace(/<(?=[A-Za-z/!?])/g, "&lt;")
  );
}

let installed = false;

/** Patch the serializer once (affects every editor and the tests). */
export function installMinimalEscaping() {
  if (installed) return;
  installed = true;
  const proto = MarkdownManager.prototype as any;
  const original = proto.encodeTextForMarkdown;
  proto.encodeTextForMarkdown = function (text: string, node: any, parentNode: any) {
    // the original returns text untouched inside code; probe it with a char it would escape
    const asCode = original.call(this, "*", node, parentNode) === "*";
    return asCode ? text : minimalEscape(text);
  };
}
