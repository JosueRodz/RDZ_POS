import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "@/components/AppShell";
import { ManagerRoute } from "@/components/ManagerRoute";
import { SessionGate } from "@/app/auth/SessionGate";
import { RegisterScreen } from "@/app/register/RegisterScreen";
import { TabsScreen } from "@/app/tabs/TabsScreen";
import { CatalogScreen } from "@/app/catalog/CatalogScreen";
import { CloseoutScreen } from "@/app/closeout/CloseoutScreen";
import { ReversalsScreen } from "@/app/reversals/ReversalsScreen";
import { ReportsScreen } from "@/app/reports/ReportsScreen";
import { SettingsScreen } from "@/app/settings/SettingsScreen";
import { StaffScreen } from "@/app/staff/StaffScreen";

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
            <Route path="/closeout" element={<CloseoutScreen />} />
            <Route path="/reversals" element={<ReversalsScreen />} />
            <Route path="/reports" element={<ReportsScreen />} />
            <Route
              path="/staff"
              element={
                <ManagerRoute>
                  <StaffScreen />
                </ManagerRoute>
              }
            />
            <Route
              path="/settings"
              element={
                <ManagerRoute>
                  <SettingsScreen />
                </ManagerRoute>
              }
            />
          </Route>
        </Routes>
      </SessionGate>
    </HashRouter>
  );
}
