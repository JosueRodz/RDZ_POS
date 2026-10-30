import { create } from "zustand";

export interface Session {
  companyId: string;
  userId: string;
  terminalId: string;
  locationId: string;
  staffId: string | null;
}

interface SessionState {
  session: Session | null;
  setSession: (session: Session) => void;
  setStaff: (staffId: string | null) => void;
  clearSession: () => void;
}

export const useSession = create<SessionState>((set) => ({
  session: null,
  setSession: (session) => set({ session }),
  setStaff: (staffId) =>
    set((state) =>
      state.session ? { session: { ...state.session, staffId } } : state,
    ),
  clearSession: () => set({ session: null }),
}));
