import { Editor } from "@tiptap/react";
import { useEffect, useState } from "react";

type Heading = { level: number; text: string; pos: number };

function headingsOf(editor: Editor): Heading[] {
  const out: Heading[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      out.push({ level: node.attrs.level, text: node.textContent.trim() || "Untitled", pos });
      return false;
    }
    return node.type.name !== "table"; // headings don't live in tables
  });
  return out;
}

/** Table of contents for the focused note; click a heading to jump there. Highlights the section in view. */
export function Outline({ editor }: { editor: Editor | null }) {
  const [items, setItems] = useState<Heading[]>([]);
  const [current, setCurrent] = useState(-1);

  useEffect(() => {
    if (!editor || editor.isDestroyed) {
      setItems([]);
      return;
    }
    const update = () => setItems(headingsOf(editor));
    update();
    editor.on("update", update);
    return () => {
      editor.off("update", update);
    };
  }, [editor]);

  // Scroll-spy: the last heading above the top of the scroll area.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const scroller = editor.view.dom.closest("[data-pane-scroll]") as HTMLElement | null;
    if (!scroller) return;
    const onScroll = () => {
      const top = scroller.getBoundingClientRect().top + 24;
      let idx = -1;
      items.forEach((h, i) => {
        const el = editor.view.nodeDOM(h.pos) as HTMLElement | null;
        if (el && el.getBoundingClientRect().top <= top) idx = i;
      });
      setCurrent(idx === -1 && items.length ? 0 : idx);
    };
    onScroll();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [editor, items]);

  const go = (h: Heading) => {
    if (!editor) return;
    // caret first (focusing can cancel a running smooth scroll), then scroll the pane
    editor.chain().setTextSelection(h.pos + 1 + h.text.length).focus(undefined, { scrollIntoView: false }).run();
    const el = editor.view.nodeDOM(h.pos) as HTMLElement | null;
    const scroller = editor.view.dom.closest("[data-pane-scroll]") as HTMLElement | null;
    if (!el || !scroller) return;
    const top = scroller.scrollTop + el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
    requestAnimationFrame(() => scroller.scrollTo({ top, behavior: "smooth" }));
  };

  const min = Math.min(...items.map((h) => h.level), 6);
  return (
    <div className="h-full overflow-y-auto px-3 pb-6">
      <div className="px-2 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-wide text-neutral-400">Outline</div>
      {items.length === 0 ? (
        <div className="px-2 text-[12.5px] text-neutral-400">{editor ? "No headings in this note." : "No note open."}</div>
      ) : (
        items.map((h, i) => (
          <button
            key={`${h.pos}`}
            onClick={() => go(h)}
            style={{ paddingLeft: 8 + (h.level - min) * 12 }}
            className={`block w-full truncate rounded-md py-1 pr-2 text-left text-[12.5px] ${
              i === current
                ? "bg-black/[.05] font-medium text-neutral-900 dark:bg-white/[.07] dark:text-neutral-100"
                : "text-neutral-500 hover:bg-black/[.04] hover:text-neutral-800 dark:hover:bg-white/[.05] dark:hover:text-neutral-200"
            }`}
            title={h.text}
          >
            {h.text}
          </button>
        ))
      )}
    </div>
  );
}
