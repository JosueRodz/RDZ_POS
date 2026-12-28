import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@/lib/tauri";

export type UpdaterState =
  | { status: "idle"; currentVersion: string | null }
  | { status: "checking" }
  | { status: "uptodate"; currentVersion: string }
  | { status: "available"; currentVersion: string; latest: string; notes?: string | null }
  | { status: "downloading"; latest: string; downloaded: number; total: number | null }
  | { status: "installing"; latest: string }
  | { status: "ready"; latest: string }
  | { status: "error"; message: string };

/** Current app version (tauri.conf.json version at build time). */
export async function currentVersion(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    return await getVersion();
  } catch {
    return null;
  }
}

// Manual check used by Settings → App updates; AppShell also checks silently
// at launch (and daily) to show the update-available banner.
export async function checkForUpdate(): Promise<{
  latest: string;
  current: string;
  notes?: string | null;
  downloadAndInstall: (
    onProgress: (downloaded: number, total: number | null) => void,
  ) => Promise<void>;
} | null> {
  const update = await check();
  if (!update) return null;
  return {
    latest: update.version,
    current: update.currentVersion,
    notes: update.body ?? null,
    downloadAndInstall: async (onProgress) => {
      let downloaded = 0;
      let total: number | null = null;
      await update.downloadAndInstall((event) => {
        switch (event.event) {
          case "Started":
            total = event.data.contentLength ?? null;
            downloaded = 0;
            onProgress(downloaded, total);
            break;
          case "Progress":
            downloaded += event.data.chunkLength;
            onProgress(downloaded, total);
            break;
          case "Finished":
            onProgress(downloaded, total);
            break;
        }
      });
    },
  };
}

export async function relaunchApp(): Promise<void> {
  await relaunch();
}
