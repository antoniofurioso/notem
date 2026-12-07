import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";

/** `[[target#heading|alias]]` */
export const WIKILINK_RE = /\[\[([^[\]|#^\n]+)(#[^[\]|\n]*)?(?:\|([^[\]\n]*))?\]\]/g;
/** `[!type]` at the start of a quote's first line, Obsidian callout syntax. */
export const CALLOUT_RE = /^\[!([A-Za-z-]+)\][+-]?/;

export type WikiOptions = {
  /** Does a note with this link target exist? */
  exists: (target: string) => boolean;
  /** Open (or create) the note for a link target; `newTab` on ⌘-click. */
  open: (target: string, newTab: boolean) => void;
  /** A normal Markdown link `[text](href)` was clicked. */
  openHref: (href: string, newTab: boolean) => void;
  /** `![[image.png]]` → URL to show it, or null. */
  embedSrc: (target: string) => string | null;
};

function decorate(doc: PMNode, selFrom: number, selTo: number, exists: WikiOptions["exists"], embedSrc: WikiOptions["embedSrc"]) {
  const decos: Decoration[] = [];

  doc.descendants((node, pos) => {
    // Callouts: a blockquote whose first paragraph starts with [!type]
    if (node.type.name === "blockquote") {
      const first = node.firstChild;
      const m = first?.textContent.match(CALLOUT_RE);
      if (first && m) {
        const type = m[1].toLowerCase();
        decos.push(Decoration.node(pos, pos + node.nodeSize, { class: `callout callout-${type}`, "data-callout": type }));
        const start = pos + 2; // blockquote open + paragraph open
        decos.push(Decoration.inline(start, start + m[0].length, { class: "callout-marker" }));
        // title = rest of the marker's line (the body may follow after a soft line break)
        const text = first.textContent;
        const nl = text.indexOf("\n");
        const titleEnd = nl < 0 ? text.length : nl;
        if (titleEnd > m[0].length) decos.push(Decoration.inline(start + m[0].length, start + titleEnd, { class: "callout-title" }));
      }
      return true;
    }

    if (!node.isText || !node.text) return true;
    if (node.marks.some((m) => m.type.name === "code")) return false;
    const text = node.text;
    WIKILINK_RE.lastIndex = 0;
    for (let m: RegExpExecArray | null; (m = WIKILINK_RE.exec(text)); ) {
      const from = pos + m.index;
      const to = from + m[0].length;
      const target = m[1].trim();
      const alias = m[3]?.trim() ? m[3] : undefined;
      const labelFrom = alias !== undefined ? to - 2 - alias.length : from + 2;
      const labelTo = to - 2;
      const bang = m.index > 0 && text[m.index - 1] === "!";
      const src = bang ? embedSrc(target) : null;
      if (src) {
        // ![[image.png]]: show the image; the raw syntax only while the caret is on it
        const start = from - 1;
        const onIt = selFrom <= to && selTo >= start;
        decos.push(Decoration.inline(start, to, { class: onIt ? "md-syntax" : "md-hidden" }));
        decos.push(
          Decoration.widget(
            to,
            () => {
              const img = document.createElement("img");
              img.src = src;
              img.className = "wiki-embed";
              img.dataset.target = target;
              img.alt = target;
              img.draggable = false;
              return img;
            },
            { side: 1, key: `embed:${src}` },
          ),
        );
        continue;
      }
      const editing = selFrom <= to && selTo >= from; // caret touches the link → show raw
      const cls = `wikilink${exists(target) ? "" : " wikilink-missing"}`;
      decos.push(Decoration.inline(labelFrom, labelTo, { class: cls, "data-target": target, title: target }));
      if (!editing) {
        decos.push(Decoration.inline(from, labelFrom, { class: "md-hidden" }));
        decos.push(Decoration.inline(labelTo, to, { class: "md-hidden" }));
      } else {
        decos.push(Decoration.inline(from, labelFrom, { class: "md-syntax" }));
        decos.push(Decoration.inline(labelTo, to, { class: "md-syntax" }));
      }
    }
    return false;
  });

  return DecorationSet.create(doc, decos);
}

/**
 * Obsidian syntax shown Notion-style without changing the Markdown:
 * `[[wikilinks]]` render as clickable links, `> [!note]` quotes as callouts.
 */
export const ObsidianSyntax = Extension.create<WikiOptions>({
  name: "obsidianSyntax",
  addOptions() {
    return { exists: () => true, open: () => {}, openHref: () => {}, embedSrc: () => null };
  },
  addProseMirrorPlugins() {
    const opts = this.options;
    return [
      new Plugin({
        key: new PluginKey("obsidianSyntax"),
        props: {
          decorations: (state) => decorate(state.doc, state.selection.from, state.selection.to, opts.exists, opts.embedSrc),
          handleDOMEvents: {
            mousedown: (_view, event) => {
              if (event.button !== 0 || event.altKey) return false; // ⌥-click to place the caret in a link
              const target = event.target as HTMLElement;
              const wiki = target.closest?.(".wikilink, .wiki-embed") as HTMLElement | null;
              if (wiki) {
                event.preventDefault();
                opts.open(wiki.dataset.target ?? "", event.metaKey);
                return true;
              }
              const a = target.closest?.("a[href]") as HTMLAnchorElement | null;
              if (a) {
                event.preventDefault();
                opts.openHref(a.getAttribute("href") ?? "", event.metaKey);
                return true;
              }
              return false;
            },
          },
        },
      }),
    ];
  },
});

/**
 * Find the note a wikilink points to.
 * `[[folder/Note]]` → that path. `[[Note]]` → same folder first, then the shortest path.
 */
export function resolveWikilink(target: string, notes: string[], fromPath: string, root: string): string | null {
  const t = target.replace(/\.md$/i, "").replace(/^\/+/, "").toLowerCase();
  if (!t) return null;
  const rel = (p: string) => p.slice(root.length + 1).replace(/\.md$/i, "").toLowerCase();
  if (t.includes("/")) {
    const exact = notes.find((p) => rel(p) === t);
    if (exact) return exact;
  }
  const matches = notes.filter((p) => rel(p) === t || rel(p).endsWith("/" + t));
  if (!matches.length) return null;
  const dir = fromPath.slice(0, fromPath.lastIndexOf("/") + 1);
  return matches.find((p) => p.startsWith(dir) && !p.slice(dir.length).includes("/")) ?? [...matches].sort((a, b) => a.length - b.length)[0];
}

export type HrefTarget = { kind: "web"; url: string } | { kind: "note"; path: string } | { kind: "file"; path: string } | null;

/**
 * Resolve a Markdown link's href from the note at `fromPath`.
 * Web/mail links → browser. Relative paths (percent-encoded, `../` ok) → a note
 * in the vault; `/x.md` is vault-root relative like in Obsidian.
 */
export function resolveHref(href: string, fromPath: string, root: string, notes: string[]): HrefTarget {
  const h = href.trim();
  if (!h || h.startsWith("#")) return null;
  if (/^(https?:|mailto:)/i.test(h)) return { kind: "web", url: h };
  if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return null; // other schemes: ignore
  let p = h.replace(/[?#].*$/, "");
  try {
    p = decodeURIComponent(p);
  } catch {
    /* keep raw */
  }
  const base = p.startsWith("/") ? root : fromPath.slice(0, fromPath.lastIndexOf("/"));
  const parts: string[] = [];
  for (const seg of `${base}/${p.replace(/^\/+/, "")}`.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  const abs = "/" + parts.join("/");
  if (!abs.startsWith(root + "/")) return null;
  const lower = new Map(notes.map((n) => [n.toLowerCase(), n]));
  const hit = lower.get(abs.toLowerCase()) ?? lower.get((abs + ".md").toLowerCase());
  if (hit) return { kind: "note", path: hit };
  return { kind: "file", path: abs };
}

/**
 * `[[photo.png]]` / `![[doc.pdf]]`: find a non-note file by name or path
 * (same folder first, then shortest path), like Obsidian.
 */
export function resolveFileLink(target: string, files: string[], fromPath: string, root: string): string | null {
  const t = target.replace(/^\/+/, "").toLowerCase();
  if (!t || /\.md$/i.test(t) || !/\.[a-z0-9]+$/i.test(t)) return null;
  const rel = (p: string) => p.slice(root.length + 1).toLowerCase();
  const matches = files.filter((p) => !/\.md$/i.test(p) && (rel(p) === t || rel(p).endsWith("/" + t)));
  if (!matches.length) return null;
  const dir = fromPath.slice(0, fromPath.lastIndexOf("/") + 1);
  return (
    matches.find((p) => rel(p) === t) ??
    matches.find((p) => p.startsWith(dir) && !p.slice(dir.length).includes("/")) ??
    [...matches].sort((a, b) => a.length - b.length)[0]
  );
}
