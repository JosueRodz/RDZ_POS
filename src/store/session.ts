import { create } from "zustand";
import type { TaxRate } from "@/lib/money";
import type { StaffRole } from "@/lib/types";

export const DEFAULT_TABLE_COUNT = 12;
export const MIN_TABLE_COUNT = 1;
export const MAX_TABLE_COUNT = 50;
export const TABLE_COUNT_KEY = "tableCount";

export interface Session {
  companyId: string;
  userId: string;
  terminalId: string;
  locationId: string;
  staffId: string | null;
  staffName: string | null;
  staffRole: StaffRole | null;
  devMode: boolean;
  companyName: string | null;
  locationName?: string | null;
  locationTimezone?: string | null;
  taxes: TaxRate[];
  tableCount: number;
}

interface SessionState {
  session: Session | null;
  setSession: (session: Session) => void;
  setStaff: (
    staffId: string | null,
    staffName: string | null,
    staffRole?: StaffRole | null,
  ) => void;
  setTableCount: (value: unknown) => void;
  /** Lock to the staff PIN screen: keep the company session, clear staff identity. */
  lockStaff: () => void;
  clearSession: () => void;
}

export function clampTableCount(value: unknown): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isFinite(parsed)) return DEFAULT_TABLE_COUNT;
  const integer = Math.trunc(parsed);
  if (integer < MIN_TABLE_COUNT) return MIN_TABLE_COUNT;
  if (integer > MAX_TABLE_COUNT) return MAX_TABLE_COUNT;
  return integer;
}

export function isManagerSession(session: Session | null): boolean {
  return session?.staffRole === "manager";
}

export const useSession = create<SessionState>((set) => ({
  session: null,
  setSession: (session) => set({ session }),
  setStaff: (staffId, staffName, staffRole = null) =>
    set((state) =>
      state.session
        ? { session: { ...state.session, staffId, staffName, staffRole } }
        : state,
    ),
  setTableCount: (value) =>
    set((state) =>
      state.session
        ? { session: { ...state.session, tableCount: clampTableCount(value) } }
        : state,
    ),
  lockStaff: () =>
    set((state) =>
      state.session
        ? { session: { ...state.session, staffId: null, staffName: null, staffRole: null } }
        : state,
    ),
  clearSession: () => set({ session: null }),
}));
