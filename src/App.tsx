import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "@/components/AppShell";
import { SessionGate } from "@/app/auth/SessionGate";
import { RegisterScreen } from "@/app/register/RegisterScreen";
import { StubScreen } from "@/app/StubScreen";

export default function App() {
  return (
    <HashRouter>
      <SessionGate>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<Navigate to="/register" replace />} />
            <Route path="/register" element={<RegisterScreen />} />
            <Route path="/tabs" element={<StubScreen nameKey="nav.tabs" milestone="M4/M6" />} />
            <Route path="/catalog" element={<StubScreen nameKey="nav.catalog" milestone="M6" />} />
            <Route path="/closeout" element={<StubScreen nameKey="nav.closeout" milestone="M6" />} />
            <Route path="/reversals" element={<StubScreen nameKey="nav.reversals" milestone="M6" />} />
            <Route path="/reports" element={<StubScreen nameKey="nav.reports" milestone="M6" />} />
            <Route path="/settings" element={<StubScreen nameKey="nav.settings" milestone="M6" />} />
          </Route>
        </Routes>
      </SessionGate>
    </HashRouter>
  );
}
