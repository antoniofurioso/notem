import { ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ExternalLink } from "lucide-react";
import type { PropValue } from "../lib/frontmatter";
import { PropType, isEmpty, listOf, optionColor, textOf, looksLikeDate } from "./model";

const CHIP: Record<string, string> = {
  gray: "bg-neutral-500/15 text-neutral-700 dark:text-neutral-300",
  brown: "bg-amber-900/15 text-amber-900 dark:text-amber-200",
  orange: "bg-orange-500/15 text-orange-800 dark:text-orange-300",
  yellow: "bg-yellow-500/20 text-yellow-800 dark:text-yellow-200",
  green: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  blue: "bg-sky-500/15 text-sky-800 dark:text-sky-300",
  purple: "bg-violet-500/15 text-violet-800 dark:text-violet-300",
  pink: "bg-pink-500/15 text-pink-800 dark:text-pink-300",
  red: "bg-red-500/15 text-red-800 dark:text-red-300",
};

export function Chip({ label }: { label: string }) {
  return <span className={`inline-block max-w-full truncate rounded px-1.5 py-px text-[12.5px] leading-5 ${CHIP[optionColor(label)]}`}>{label}</span>;
}

type DisplayProps = {
  type: PropType;
  value: PropValue | undefined;
  wrap?: boolean;
  /** relation names → note path */
  resolveTitle: (name: string) => string | null;
  openPath: (path: string, newTab: boolean) => void;
  openUrl: (url: string) => void;
  onToggle?: () => void;
};

/** Read-only rendering of a property value, Notion-style. */
export function ValueView({ type, value, wrap, resolveTitle, openPath, openUrl, onToggle }: DisplayProps) {
  const flex = wrap ? "flex-wrap" : "flex-nowrap overflow-hidden";
  if (type === "checkbox") {
    const on = value === true || value === "Yes" || value === "true";
    return (
      <button
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onToggle?.();
        }}
        className={`flex h-4 w-4 items-center justify-center rounded-[3px] border ${on ? "border-blue-500 bg-blue-500 text-white" : "border-neutral-400/70"}`}
      >
        {on && <Check size={12} strokeWidth={3} />}
      </button>
    );
  }
  if (isEmpty(value)) return null;
  if (type === "select") return <Chip label={textOf(value)} />;
  if (type === "multi_select")
    return (
      <div className={`flex gap-1 ${flex}`}>
        {listOf(value).map((v) => (
          <Chip key={v} label={v} />
        ))}
      </div>
    );
  if (type === "relation")
    return (
      <div className={`flex gap-x-2 ${flex}`}>
        {listOf(value).map((name) => {
          const p = resolveTitle(name);
          return p ? (
            <button
              key={name}
              onClick={(e) => {
                e.stopPropagation();
                openPath(p, e.metaKey);
              }}
              className="truncate border-b border-current/20 text-left hover:border-current"
            >
              {name}
            </button>
          ) : (
            <span key={name} className="truncate">
              {name}
            </span>
          );
        })}
      </div>
    );
  if (type === "url" || type === "email") {
    const s = textOf(value);
    const href = type === "email" ? `mailto:${s}` : s;
    return (
      <span className="flex min-w-0 items-center gap-1">
        <span className={`${wrap ? "break-all" : "truncate"} underline decoration-current/30`}>{s}</span>
        <button
          title="Open"
          onClick={(e) => {
            e.stopPropagation();
            openUrl(href);
          }}
          className="shrink-0 rounded p-0.5 text-neutral-400 hover:bg-black/[.06] dark:hover:bg-white/[.08]"
        >
          <ExternalLink size={12} />
        </button>
      </span>
    );
  }
  return <span className={wrap ? "whitespace-pre-wrap break-words" : "truncate"}>{textOf(value)}</span>;
}

/**
 * Floats over `anchor` in a layer on <body>, so scrolling tables and
 * overflow:hidden cells can't clip it. Follows the anchor while open.
 */
export function Floating({ anchor, children, minWidth = 220 }: { anchor: HTMLElement; children: ReactNode; minWidth?: number }) {
  const [rect, setRect] = useState(() => anchor.getBoundingClientRect());
  useLayoutEffect(() => {
    let raf = 0;
    const tick = () => {
      const r = anchor.getBoundingClientRect();
      setRect((o) => (o.top === r.top && o.left === r.left && o.width === r.width ? o : r));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [anchor]);
  const width = Math.max(rect.width, minWidth);
  return createPortal(
    <div
      style={{ position: "fixed", top: Math.min(rect.top, window.innerHeight - 80), left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), width, zIndex: 60 }}
      className="text-neutral-800 dark:text-neutral-100"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}

/** Inline editor shown over a cell. Calls onCommit with the new value (undefined = clear). */
export function CellEditor({
  type,
  value,
  options,
  anchor,
  onCommit,
  onCancel,
}: {
  type: PropType;
  value: PropValue | undefined;
  options: string[];
  anchor: HTMLElement;
  onCommit: (v: PropValue | undefined) => void;
  onCancel: () => void;
}) {
  return (
    <Floating anchor={anchor} minWidth={type === "select" || type === "multi_select" ? 256 : 220}>
      <EditorBody type={type} value={value} options={options} onCommit={onCommit} onCancel={onCancel} />
    </Floating>
  );
}

function EditorBody({
  type,
  value,
  options,
  onCommit,
  onCancel,
}: {
  type: PropType;
  value: PropValue | undefined;
  options: string[];
  onCommit: (v: PropValue | undefined) => void;
  onCancel: () => void;
}) {
  if (type === "select" || type === "multi_select") return <OptionPicker multi={type === "multi_select"} value={value} options={options} onCommit={onCommit} onCancel={onCancel} />;
  const initial = textOf(value);
  const iso = type === "date" && (initial === "" || /^\d{4}-\d{2}-\d{2}$/.test(initial));
  return (
    <TextEditor
      initial={initial}
      inputType={type === "number" ? "number" : iso ? "date" : "text"}
      multiline={type === "text"}
      onCancel={onCancel}
      onCommit={(s) => {
        const t = s.trim();
        if (!t) return onCommit(undefined);
        if (type === "number") return onCommit(isNaN(Number(t)) ? t : Number(t));
        if (type === "relation") return onCommit(t);
        if (type === "date" && !iso && !looksLikeDate(t)) return onCommit(t);
        onCommit(t);
      }}
    />
  );
}

function TextEditor({
  initial,
  inputType,
  multiline,
  onCommit,
  onCancel,
}: {
  initial: string;
  inputType: string;
  multiline: boolean;
  onCommit: (s: string) => void;
  onCancel: () => void;
}) {
  const [v, setV] = useState(initial);
  const done = useRef(false);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    commit && v !== initial ? onCommit(v) : onCancel();
  };
  const common = {
    autoFocus: true,
    value: v,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV(e.target.value),
    onBlur: () => finish(true),
    onKeyDown: (e: React.KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") finish(false);
      if (e.key === "Enter" && !(multiline && e.shiftKey)) {
        e.preventDefault();
        finish(true);
      }
    },
    className: "w-full resize-none bg-transparent outline-none text-[14px] leading-6",
  };
  return (
    <div className="w-full rounded-md bg-white p-1.5 shadow-[0_0_0_1px_rgba(0,0,0,.08),0_8px_24px_rgba(0,0,0,.15)] dark:bg-neutral-800">
      {multiline ? <textarea rows={Math.min(8, Math.max(1, v.split("\n").length))} {...common} /> : <input type={inputType} {...common} />}
    </div>
  );
}

function OptionPicker({
  multi,
  value,
  options,
  onCommit,
  onCancel,
}: {
  multi: boolean;
  value: PropValue | undefined;
  options: string[];
  onCommit: (v: PropValue | undefined) => void;
  onCancel: () => void;
}) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string[]>(() => (multi ? listOf(value) : isEmpty(value) ? [] : [textOf(value)]));
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(sel);
  latest.current = sel;
  const shown = useMemo(() => options.filter((o) => o.toLowerCase().includes(q.trim().toLowerCase())), [options, q]);
  const canCreate = q.trim() && !options.some((o) => o.toLowerCase() === q.trim().toLowerCase());

  const commit = (s: string[]) => (multi ? onCommit(s.length ? s : undefined) : onCommit(s[0]));
  const pick = (o: string) => {
    if (!multi) return commit(sel[0] === o ? [] : [o]);
    setSel((s) => (s.includes(o) ? s.filter((x) => x !== o) : [...s, o]));
    setQ("");
  };

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        if (multi) commit(latest.current);
        else onCancel();
      }
    };
    window.addEventListener("mousedown", down, true);
    return () => window.removeEventListener("mousedown", down, true);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={ref} className="w-full rounded-md bg-white p-1.5 text-[13px] shadow-[0_0_0_1px_rgba(0,0,0,.08),0_8px_24px_rgba(0,0,0,.15)] dark:bg-neutral-800">
      <div className="mb-1 flex flex-wrap gap-1 px-1">
        {sel.map((s) => (
          <button key={s} onClick={() => pick(s)} title="Remove">
            <Chip label={`${s} ×`} />
          </button>
        ))}
      </div>
      <input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={multi ? "Search or create options…" : "Search or create an option…"}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") multi ? commit(sel) : onCancel();
          if (e.key === "Enter") {
            e.preventDefault();
            if (canCreate) pick(q.trim());
            else if (shown[0]) pick(shown[0]);
            else if (multi) commit(sel);
          }
        }}
        className="mb-1 w-full rounded bg-black/[.04] px-2 py-1 outline-none dark:bg-white/[.06]"
      />
      <div className="max-h-56 overflow-y-auto">
        {shown.map((o) => (
          <button key={o} onClick={() => pick(o)} className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-black/[.05] dark:hover:bg-white/[.07]">
            <Chip label={o} />
            {sel.includes(o) && <Check size={13} className="ml-auto text-neutral-500" />}
          </button>
        ))}
        {canCreate && (
          <button onClick={() => pick(q.trim())} className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-black/[.05] dark:hover:bg-white/[.07]">
            <span className="text-neutral-500">Create</span> <Chip label={q.trim()} />
          </button>
        )}
      </div>
      {multi && (
        <div className="mt-1 flex justify-end">
          <button onClick={() => commit(sel)} className="rounded bg-blue-600 px-2 py-0.5 text-white">
            Done
          </button>
        </div>
      )}
    </div>
  );
}
