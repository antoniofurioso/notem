import { useEffect, useState } from "react";
import { check, Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { getVersion } from "@tauri-apps/api/app";
import { message } from "@tauri-apps/plugin-dialog";
import { Download, X } from "lucide-react";
import { flushAllNotes } from "../editor/useNote";
import { store } from "../lib/settings";

export const CHECK_UPDATES_EVENT = "notem:check-updates";

/**
 * Checks GitHub Releases for a newer signed build: quietly ~5 s after launch
 * (unless turned off in Settings) and on demand from the menu.
 */
export function UpdateBanner() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (manual: boolean) => {
    try {
      const u = await check();
      if (u) setUpdate(u);
      else if (manual) message(`You're on the latest version (${await getVersion()}).`, { title: "Notem" });
    } catch (e) {
      if (manual) message(`Couldn't check for updates.\n\n${e}`, { title: "Notem", kind: "error" });
    }
  };

  useEffect(() => {
    const t = window.setTimeout(async () => {
      const auto = await (await store()).get<boolean>("autoUpdate");
      if (auto !== false) run(false);
    }, 5000);
    const onManual = () => run(true);
    window.addEventListener(CHECK_UPDATES_EVENT, onManual);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener(CHECK_UPDATES_EVENT, onManual);
    };
  }, []);

  if (!update) return null;

  const install = async () => {
    setError(null);
    setProgress(0);
    try {
      await flushAllNotes();
      let total = 0;
      let done = 0;
      await update.downloadAndInstall((ev) => {
        if (ev.event === "Started") total = ev.data.contentLength ?? 0;
        else if (ev.event === "Progress") {
          done += ev.data.chunkLength;
          setProgress(total ? done / total : null);
        } else if (ev.event === "Finished") setProgress(1);
      });
      await relaunch();
    } catch (e) {
      setProgress(null);
      setError(String(e));
    }
  };

  return (
    <div className="fixed bottom-4 right-4 z-40 w-80 rounded-xl border border-black/10 bg-white p-3.5 text-[13px] shadow-2xl dark:border-white/10 dark:bg-neutral-800">
      <div className="flex items-start gap-2">
        <Download size={16} className="mt-0.5 shrink-0 text-blue-500" />
        <div className="min-w-0 flex-1">
          <div className="font-medium">Notem {update.version} is available</div>
          <div className="text-[12px] text-neutral-500">You have {update.currentVersion}. Your notes are saved before restarting.</div>
          {progress !== null && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/[.06] dark:bg-white/[.08]">
              <div className="h-full bg-blue-500 transition-[width]" style={{ width: `${Math.round((progress ?? 0.05) * 100)}%` }} />
            </div>
          )}
          {error && <div className="mt-1 text-[12px] text-red-600 dark:text-red-400">{error}</div>}
          {progress === null && (
            <div className="mt-2.5 flex gap-2">
              <button onClick={install} className="rounded-md bg-blue-600 px-2.5 py-1 text-white hover:bg-blue-700">
                Install and restart
              </button>
              <button onClick={() => setUpdate(null)} className="rounded-md px-2.5 py-1 hover:bg-black/[.05] dark:hover:bg-white/[.08]">
                Later
              </button>
            </div>
          )}
        </div>
        {progress === null && (
          <button onClick={() => setUpdate(null)} className="rounded p-0.5 text-neutral-400 hover:bg-black/[.05] dark:hover:bg-white/[.08]">
            <X size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
