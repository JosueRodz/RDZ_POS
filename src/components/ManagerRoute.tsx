import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { isManagerSession, useSession } from "@/store/session";

export function ManagerRoute({ children }: { children: ReactNode }) {
  const session = useSession((s) => s.session);
  if (!isManagerSession(session)) {
    return <Navigate to="/tabs" replace />;
  }
  return <>{children}</>;
}
