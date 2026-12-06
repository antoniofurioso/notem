import { useEffect, useRef } from "react";

export type MenuItem = { label: string; onSelect: () => void; danger?: boolean } | "separator";

type Props = { x: number; y: number; items: MenuItem[]; onClose: () => void };

export function ContextMenu({ x, y, items, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  // keep inside the viewport
  const left = Math.min(x, window.innerWidth - 200);
  const top = Math.min(y, window.innerHeight - items.length * 28 - 16);

  return (
    <div
      ref={ref}
      style={{ left, top }}
      className="fixed z-50 min-w-[180px] rounded-lg border border-black/10 bg-white/95 p-1 text-[13px] shadow-xl backdrop-blur dark:border-white/10 dark:bg-neutral-800/95"
    >
      {items.map((it, i) =>
        it === "separator" ? (
          <div key={i} className="my-1 h-px bg-black/10 dark:bg-white/10" />
        ) : (
          <button
            key={i}
            onClick={() => {
              onClose();
              it.onSelect();
            }}
            className={`block w-full rounded px-2.5 py-1 text-left hover:bg-blue-500 hover:text-white ${
              it.danger ? "text-red-600 dark:text-red-400" : ""
            }`}
          >
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}
