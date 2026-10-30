import { create } from "zustand";

export type SyncStatus = "idle" | "syncing" | "offline";

interface SyncState {
  status: SyncStatus;
  pendingCount: number;
  lastSyncAt: string | null;
  setStatus: (status: SyncStatus) => void;
  setPendingCount: (pendingCount: number) => void;
  markSynced: (pendingCount: number) => void;
}

export const useSync = create<SyncState>((set) => ({
  status: "idle",
  pendingCount: 0,
  lastSyncAt: null,
  setStatus: (status) => set({ status }),
  setPendingCount: (pendingCount) => set({ pendingCount }),
  markSynced: (pendingCount) =>
    set({ pendingCount, lastSyncAt: new Date().toISOString() }),
}));
