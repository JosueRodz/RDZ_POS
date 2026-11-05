import { create } from "zustand";
import {
  DEFAULT_COMPANY_PROFILE,
  DEFAULT_OPERATIONAL_SETTINGS,
  type CompanyProfileCache,
  type OperationalSettings,
} from "@/lib/settings/model";

interface SettingsState {
  settings: OperationalSettings;
  profile: CompanyProfileCache;
  loaded: boolean;
  lastSavedAt: number | null;
  hydrate: (
    settings: OperationalSettings,
    profile: CompanyProfileCache,
  ) => void;
  setSettings: (settings: OperationalSettings) => void;
  setProfile: (profile: CompanyProfileCache) => void;
  markSaved: (at?: number) => void;
}

export const useSettings = create<SettingsState>((set) => ({
  settings: DEFAULT_OPERATIONAL_SETTINGS,
  profile: DEFAULT_COMPANY_PROFILE,
  loaded: false,
  lastSavedAt: null,
  hydrate: (settings, profile) =>
    set({ settings, profile, loaded: true }),
  setSettings: (settings) => set({ settings }),
  setProfile: (profile) => set({ profile }),
  markSaved: (at = Date.now()) => set({ lastSavedAt: at }),
}));
