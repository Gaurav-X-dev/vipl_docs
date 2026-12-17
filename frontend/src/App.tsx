import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth";
import { Loading } from "./components";
import { AppLayout } from "./layout";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Cases from "./pages/Cases";
import MyCases from "./pages/MyCases";
import ActivityLog from "./pages/ActivityLog";
import CaseDetail from "./pages/CaseDetail";
import Imports from "./pages/Imports";
import StaffPage from "./pages/Staff";
import StaffDetail from "./pages/StaffDetail";
import HR from "./pages/HR";
import Reports from "./pages/Reports";
import Audit from "./pages/Audit";
import Admin from "./pages/Admin";

function Protected() {
  const { user, loading } = useAuth();
  if (loading) return <Loading label="Opening secure workspace…" />;
  return user ? <AppLayout /> : <Navigate to="/login" replace />;
}
export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Protected />}>
        <Route index element={<Dashboard />} />
        <Route path="cases" element={<Cases />} />
        {/* The sidebar links here; the category comes from the path and
            the company and status bucket from the querystring. */}
        <Route path="investigation" element={<Cases />} />
        <Route path="death-claim" element={<Cases />} />
        <Route path="my-cases" element={<MyCases />} />
        <Route path="attendance" element={<Navigate to="/" replace />} />
        <Route path="activity" element={<ActivityLog />} />
        <Route path="cases/:id" element={<CaseDetail />} />
        <Route path="investigations/:id" element={<CaseDetail />} />
        <Route path="death-claims/:id" element={<CaseDetail />} />
        <Route path="cases/assigned-to-me" element={<MyCases />} />
        <Route path="imports" element={<Imports />} />
        <Route
          path="imports/investigation"
          element={<Imports category="INVESTIGATION" />}
        />
        <Route
          path="imports/death-claim"
          element={<Imports category="DEATH_CLAIM" />}
        />
        <Route path="staff" element={<StaffPage />} />
        <Route path="staff/:id" element={<StaffDetail />} />
        <Route path="hr" element={<HR />} />
        <Route path="companies" element={<Navigate to="/" replace />} />
        <Route path="templates" element={<Navigate to="/" replace />} />
        <Route path="reports" element={<Reports />} />
        <Route path="audit" element={<Audit />} />
        <Route path="admin" element={<Admin />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
