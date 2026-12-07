import { useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { message } from "@tauri-apps/plugin-dialog";
import { ExternalLink, FolderSearch } from "lucide-react";
import { api, baseName, fileKind } from "../lib/api";
import { VAULT_CHANGED_EVENT } from "../editor/useNote";

const showError = (e: unknown) => message(String(e), { title: "Notem", kind: "error" });

function assetUrl(path: string, v: number) {
  try {
    return `${convertFileSrc(path)}?v=${v}`;
  } catch {
    return path;
  }
}

/** Shows an image or a PDF from the folder in a tab. Reloads if the file changes on disk. */
export function FileViewer({ path }: { path: string }) {
  const kind = fileKind(path);
  const [version, setVersion] = useState(() => Date.now());
  const [actual, setActual] = useState(false); // image: fit vs 100%
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState(false);

  // (the viewer is keyed by path, so state starts fresh for each file)
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<string[]>).detail.some((p) => p === path)) {
        setFailed(false);
        setVersion(Date.now());
      }
    };
    window.addEventListener(VAULT_CHANGED_EVENT, on);
    return () => window.removeEventListener(VAULT_CHANGED_EVENT, on);
  }, [path]);

  const src = assetUrl(path, version);
  const bar = (
    <div className="@container flex h-9 shrink-0 items-center gap-2 whitespace-nowrap border-b border-black/[.06] px-3 text-[12px] text-neutral-500 dark:border-white/[.08]">
      <span className="min-w-0 truncate font-medium text-neutral-700 dark:text-neutral-200">{baseName(path)}</span>
      {size && <span className="hidden shrink-0 @sm:inline">{size.w} × {size.h}</span>}
      {kind === "image" && size && (
        <button onClick={() => setActual((a) => !a)} className="shrink-0 rounded px-1.5 py-0.5 hover:bg-black/[.05] dark:hover:bg-white/[.08]">
          {actual ? "Fit" : "100%"}
        </button>
      )}
      <div className="flex-1" />
      <button
        onClick={() => api.openWithDefaultApp(path).catch(showError)}
        className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 hover:bg-black/[.05] dark:hover:bg-white/[.08]"
        title="Open in Preview"
      >
        <ExternalLink size={13} /> <span className="hidden @md:inline">Open in Preview</span>
      </button>
      <button
        onClick={() => api.revealInFinder(path).catch(showError)}
        className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 hover:bg-black/[.05] dark:hover:bg-white/[.08]"
        title="Show in Finder"
      >
        <FolderSearch size={13} /> <span className="hidden @md:inline">Show in Finder</span>
      </button>
    </div>
  );

  if (kind === "pdf")
    return (
      <div className="flex h-full flex-col">
        {bar}
        <iframe key={src} src={src} title={baseName(path)} className="min-h-0 w-full flex-1 border-0 bg-neutral-100 dark:bg-neutral-800" />
      </div>
    );

  return (
    <div className="flex h-full flex-col">
      {bar}
      <div className={`min-h-0 flex-1 overflow-auto bg-[repeating-conic-gradient(rgb(0_0_0/.04)_0_25%,transparent_0_50%)] bg-[length:20px_20px] ${actual ? "" : "flex items-center justify-center p-6"}`}>
        {failed ? (
          <div className="flex h-full items-center justify-center text-[13px] text-neutral-400">This image can't be shown here. Try “Open in Preview”.</div>
        ) : (
          <img
            key={src}
            src={src}
            alt={baseName(path)}
            draggable={false}
            onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onError={() => setFailed(true)}
            onClick={() => size && setActual((a) => !a)}
            className={actual ? "max-w-none cursor-zoom-out" : "max-h-full max-w-full cursor-zoom-in object-contain shadow-sm"}
          />
        )}
      </div>
    </div>
  );
}
