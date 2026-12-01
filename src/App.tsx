import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { AppShell } from "@/components/AppShell";
import { ManagerRoute } from "@/components/ManagerRoute";
import { SessionGate } from "@/app/auth/SessionGate";
import { RegisterScreen } from "@/app/register/RegisterScreen";
import { TabsScreen } from "@/app/tabs/TabsScreen";
import { CatalogScreen } from "@/app/catalog/CatalogScreen";
import { lazy, Suspense } from "react";

const CloseoutScreen = lazy(() =>
  import("@/app/closeout/CloseoutScreen").then((m) => ({ default: m.CloseoutScreen })),
);
const ReversalsScreen = lazy(() =>
  import("@/app/reversals/ReversalsScreen").then((m) => ({ default: m.ReversalsScreen })),
);
const ReportsScreen = lazy(() =>
  import("@/app/reports/ReportsScreen").then((m) => ({ default: m.ReportsScreen })),
);
const SettingsScreen = lazy(() =>
  import("@/app/settings/SettingsScreen").then((m) => ({ default: m.SettingsScreen })),
);
const StaffScreen = lazy(() =>
  import("@/app/staff/StaffScreen").then((m) => ({ default: m.StaffScreen })),
);

export default function App() {
  return (
    <HashRouter>
      <SessionGate>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<Navigate to="/tabs" replace />} />
            <Route path="/register" element={<RegisterScreen />} />
            <Route path="/tabs" element={<TabsScreen />} />
            <Route path="/catalog" element={<CatalogScreen />} />
            <Route
              path="/closeout"
              element={
                <Suspense fallback={<div className="p-6 text-sm text-gray-400">Loading…</div>}>
                  <CloseoutScreen />
                </Suspense>
              }
            />
            <Route
              path="/reversals"
              element={
                <Suspense fallback={<div className="p-6 text-sm text-gray-400">Loading…</div>}>
                  <ReversalsScreen />
                </Suspense>
              }
            />
            <Route
              path="/reports"
              element={
                <Suspense fallback={<div className="p-6 text-sm text-gray-400">Loading…</div>}>
                  <ReportsScreen />
                </Suspense>
              }
            />
            <Route
              path="/staff"
              element={
                <ManagerRoute>
                  <Suspense fallback={<div className="p-6 text-sm text-gray-400">Loading…</div>}>
                    <StaffScreen />
                  </Suspense>
                </ManagerRoute>
              }
            />
            <Route
              path="/settings"
              element={
                <ManagerRoute>
                  <Suspense fallback={<div className="p-6 text-sm text-gray-400">Loading…</div>}>
                    <SettingsScreen />
                  </Suspense>
                </ManagerRoute>
              }
            />
          </Route>
        </Routes>
      </SessionGate>
      <Toaster position="top-center" richColors closeButton />
    </HashRouter>
  );
}
