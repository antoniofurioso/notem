import { useEffect, useRef } from "react";

type Props = { path: string; value: string; onChange: (v: string) => void };

/** Milestone 1 editor: a plain textarea. Replaced by TipTap in milestone 2. */
export function PlainEditor({ path, value, onChange }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  // Focus and jump to top when a new note opens.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(0, 0);
    el.scrollTop = 0;
  }, [path]);

  return (
    <textarea
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      spellCheck
      placeholder="Start writing…"
      className="block h-full w-full resize-none bg-transparent font-mono text-[14px] leading-relaxed outline-none placeholder:text-neutral-400"
    />
  );
}
