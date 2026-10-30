import { create } from "zustand";
import type { TaxRate } from "@/lib/money";

export interface Session {
  companyId: string;
  userId: string;
  terminalId: string;
  locationId: string;
  staffId: string | null;
  staffName: string | null;
  devMode: boolean;
  companyName: string | null;
  taxes: TaxRate[];
}

interface SessionState {
  session: Session | null;
  setSession: (session: Session) => void;
  setStaff: (staffId: string | null, staffName: string | null) => void;
  clearSession: () => void;
}

export const useSession = create<SessionState>((set) => ({
  session: null,
  setSession: (session) => set({ session }),
  setStaff: (staffId, staffName) =>
    set((state) =>
      state.session ? { session: { ...state.session, staffId, staffName } } : state,
    ),
  clearSession: () => set({ session: null }),
}));
