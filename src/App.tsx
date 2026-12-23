import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { AppShell } from "@/components/AppShell";
import { ManagerRoute } from "@/components/ManagerRoute";
import { SessionGate } from "@/app/auth/SessionGate";
import { lazy, Suspense } from "react";

function LoadingFallback() {
  return <div className="p-6 text-sm text-gray-400">Loading…</div>;
}

const RegisterScreen = lazy(() =>
  import("@/app/register/RegisterScreen").then((m) => ({ default: m.RegisterScreen })),
);
const TabsScreen = lazy(() =>
  import("@/app/tabs/TabsScreen").then((m) => ({ default: m.TabsScreen })),
);
const CatalogScreen = lazy(() =>
  import("@/app/catalog/CatalogScreen").then((m) => ({ default: m.CatalogScreen })),
);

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
            <Route
              path="/register"
              element={
                <Suspense fallback={<LoadingFallback />}>
                  <RegisterScreen />
                </Suspense>
              }
            />
            <Route
              path="/tabs"
              element={
                <Suspense fallback={<LoadingFallback />}>
                  <TabsScreen />
                </Suspense>
              }
            />
            <Route
              path="/catalog"
              element={
                <ManagerRoute>
                  <Suspense fallback={<LoadingFallback />}>
                    <CatalogScreen />
                  </Suspense>
                </ManagerRoute>
              }
            />
            <Route
              path="/closeout"
              element={
                <Suspense fallback={<LoadingFallback />}>
                  <CloseoutScreen />
                </Suspense>
              }
            />
            <Route
              path="/reversals"
              element={
                <Suspense fallback={<LoadingFallback />}>
                  <ReversalsScreen />
                </Suspense>
              }
            />
            <Route
              path="/reports"
              element={
                <ManagerRoute>
                  <Suspense fallback={<LoadingFallback />}>
                    <ReportsScreen />
                  </Suspense>
                </ManagerRoute>
              }
            />
            <Route
              path="/staff"
              element={
                <ManagerRoute>
                  <Suspense fallback={<LoadingFallback />}>
                    <StaffScreen />
                  </Suspense>
                </ManagerRoute>
              }
            />
            <Route
              path="/settings"
              element={
                <ManagerRoute>
                  <Suspense fallback={<LoadingFallback />}>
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
