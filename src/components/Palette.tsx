import { ReactNode, useEffect, useRef, useState } from "react";

/** Shared shell for ⌘P / ⌘⇧F: an input over a keyboard-navigable list. */
export function Palette<T>({
  placeholder,
  query,
  setQuery,
  items,
  render,
  onPick,
  onClose,
  footer,
  empty,
}: {
  placeholder: string;
  query: string;
  setQuery: (q: string) => void;
  items: T[];
  render: (item: T, active: boolean) => ReactNode;
  onPick: (item: T) => void;
  onClose: () => void;
  footer?: ReactNode;
  empty?: ReactNode;
}) {
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => setIndex(0), [items]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  return (
    <div className="fixed inset-0 z-40 flex justify-center bg-black/10 pt-[12vh] dark:bg-black/40" onMouseDown={onClose}>
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[60vh] w-[600px] flex-col overflow-hidden rounded-xl border border-black/10 bg-white shadow-2xl dark:border-white/10 dark:bg-neutral-800"
      >
        <input
          autoFocus
          value={query}
          placeholder={placeholder}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            else if (e.key === "ArrowDown") {
              e.preventDefault();
              setIndex((i) => Math.min(i + 1, items.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setIndex((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter" && items[index]) {
              e.preventDefault();
              onPick(items[index]);
            }
          }}
          className="border-b border-black/[.06] bg-transparent px-4 py-3 text-[15px] outline-none placeholder:text-neutral-400 dark:border-white/[.08]"
        />
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="px-3 py-6 text-center text-[13px] text-neutral-400">{empty ?? "No results"}</div>
          ) : (
            items.map((it, i) => (
              <div
                key={i}
                data-i={i}
                onMouseMove={() => setIndex(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onPick(it);
                }}
                className={`cursor-default rounded-md px-3 py-1.5 ${i === index ? "bg-black/[.06] dark:bg-white/[.08]" : ""}`}
              >
                {render(it, i === index)}
              </div>
            ))
          )}
        </div>
        {footer && (
          <div className="border-t border-black/[.06] px-4 py-1.5 text-[11px] text-neutral-400 dark:border-white/[.08]">{footer}</div>
        )}
      </div>
    </div>
  );
}

/** Highlight case-insensitive occurrences of `q` in `text`. */
export function Highlight({ text, q }: { text: string; q: string }) {
  const needle = q.trim().toLowerCase();
  if (!needle) return <>{text}</>;
  const parts: ReactNode[] = [];
  const lower = text.toLowerCase();
  let i = 0;
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, i)) {
    parts.push(text.slice(i, at));
    parts.push(
      <mark key={at} className="rounded-sm bg-yellow-300/60 text-inherit dark:bg-yellow-400/30">
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    i = at + needle.length;
  }
  parts.push(text.slice(i));
  return <>{parts}</>;
}
