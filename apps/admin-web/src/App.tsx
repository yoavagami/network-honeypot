import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { DetectionOverviewPage } from "./pages/DetectionOverviewPage.js";
import { TestRunsPage, TestRunPage } from "./pages/TestRunsPage.js";
import { AuthProvider, useAuth } from "./hooks/useAuth.js";
import { Layout } from "./components/Layout.js";
import { LoginPage } from "./pages/LoginPage.js";
import { OverviewPage } from "./pages/OverviewPage.js";
import { LiveStreamPage } from "./pages/LiveStreamPage.js";
import { RequestsPage } from "./pages/RequestsPage.js";
import { AgentsPage } from "./pages/AgentsPage.js";
import { AgentVisitPage } from "./pages/AgentVisitPage.js";
import { AgentSignalsPage } from "./pages/AgentSignalsPage.js";
import { IpsBreakdownPage } from "./pages/IpsBreakdownPage.js";
import { UserAgentsBreakdownPage } from "./pages/UserAgentsBreakdownPage.js";
import { ActorsPage } from "./pages/ActorsPage.js";
import { ActorProfilePage } from "./pages/ActorProfilePage.js";
import { DetectionsPage } from "./pages/DetectionsPage.js";
import { AlertsPage } from "./pages/AlertsPage.js";
import { CanariesPage } from "./pages/CanariesPage.js";
import { VulnerabilitiesPage } from "./pages/VulnerabilitiesPage.js";
import { GeographyPage } from "./pages/GeographyPage.js";
import { FirstContactPage } from "./pages/FirstContactPage.js";
import { SearchPage } from "./pages/SearchPage.js";
import { EventDetailPage } from "./pages/EventDetailPage.js";
import { AccessLogPage } from "./pages/AccessLogPage.js";
import { AccountsPage } from "./pages/AccountsPage.js";
import { MerchantsPage, MerchantTrafficPage, MerchantTrafficVisitPage, MerchantTrafficOrderPage } from "./pages/MerchantsAdmin.js";
import { TrainingDataPage } from "./pages/TrainingDataPage.js";
import { MlSettingsPage } from "./pages/MlSettingsPage.js";
import { ReadinessSitesPage, ReadinessRunsPage, ReadinessRunPage, ReadinessRequestsPage, ReadinessSettingsPage, ReadinessPlansPage } from "./readiness/AdminPages.js";
import { MerchantReadinessPage, MerchantReadinessRunPage } from "./readiness/MerchantPages.js";
import {
  MerchantAuthProvider, RequireMerchant, MerchantLayout, MerchantLoginPage, MerchantInvitePage, MerchantOverviewPage, MerchantLivePage,
  MerchantVisitsPage, MerchantVisitPage, MerchantOrdersPage, MerchantTestRunsPage, MerchantTestRunPage, MerchantOrderPage, MerchantIntegrationPage, MerchantSettingsPage,
} from "./pages/MerchantPortal.js";

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { username, loading } = useAuth();
  const location = useLocation();
  if (loading) return <p className="muted" style={{ padding: "2rem" }}>Loading…</p>;
  // Remember where the admin was going, so login can send them back there.
  if (!username) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <>{children}</>;
}

/** Regular admins who type the URL get sent to Overview, as if the page didn't exist. */
function RequireSuperadmin({ children }: { children: React.ReactNode }) {
  const { role } = useAuth();
  if (role !== "superadmin") return <Navigate to="/" replace />;
  return <>{children}</>;
}

/** Merchant portal (/m/*): its own sign-in against merchant-api, never the SOC admin session. */
function MerchantRoutes() {
  return (
    <MerchantAuthProvider>
      <Routes>
        <Route path="login" element={<MerchantLoginPage />} />
        <Route path="invite/:token" element={<MerchantInvitePage />} />
        <Route element={<RequireMerchant><MerchantLayout /></RequireMerchant>}>
          <Route index element={<MerchantOverviewPage />} />
          <Route path="live" element={<MerchantLivePage />} />
          <Route path="visits" element={<MerchantVisitsPage />} />
          <Route path="visits/:id" element={<MerchantVisitPage />} />
          <Route path="orders" element={<MerchantOrdersPage />} />
          <Route path="orders/:id" element={<MerchantOrderPage />} />
          <Route path="test-runs" element={<MerchantTestRunsPage />} />
          <Route path="test-runs/:label" element={<MerchantTestRunPage />} />
          <Route path="integration" element={<MerchantIntegrationPage />} />
          <Route path="readiness" element={<MerchantReadinessPage />} />
          <Route path="readiness/:id" element={<MerchantReadinessRunPage />} />
          <Route path="settings" element={<MerchantSettingsPage />} />
        </Route>
      </Routes>
    </MerchantAuthProvider>
  );
}

const LEGACY_HONEYPOT = ["agents", "live", "requests", "overview", "actors", "detections", "alerts", "canaries", "vulnerabilities", "geography", "first-contact", "search", "events"];

/** /requests?x=1 → /honeypot/requests?x=1, keeping the path, query and hash. */
function LegacyHoneypotRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`/honeypot${pathname}${search}${hash}`} replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/m/*" element={<MerchantRoutes />} />
      <Route path="*" element={<AdminApp />} />
    </Routes>
  );
}

function AdminApp() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          path="/"
          element={
            <RequireAuth>
              <Layout />
            </RequireAuth>
          }
        >
          {/* Agent detection (primary): the landing page */}
          <Route index element={<DetectionOverviewPage />} />
          {/* Honeypot (secondary): everything lives under /honeypot */}
          <Route path="honeypot">
            <Route index element={<OverviewPage />} />
            <Route path="agents" element={<AgentsPage />} />
            <Route path="agents/signals" element={<AgentSignalsPage />} />
            <Route path="agents/:id" element={<AgentVisitPage />} />
            <Route path="live" element={<LiveStreamPage />} />
            <Route path="requests" element={<RequestsPage />} />
            <Route path="overview/ips" element={<IpsBreakdownPage />} />
            <Route path="overview/user-agents" element={<UserAgentsBreakdownPage />} />
            <Route path="actors" element={<ActorsPage />} />
            <Route path="actors/:id" element={<ActorProfilePage />} />
            <Route path="detections" element={<DetectionsPage />} />
            <Route path="alerts" element={<AlertsPage />} />
            <Route path="canaries" element={<CanariesPage />} />
            <Route path="vulnerabilities" element={<VulnerabilitiesPage />} />
            <Route path="geography" element={<GeographyPage />} />
            <Route path="first-contact" element={<FirstContactPage />} />
            <Route path="search" element={<SearchPage />} />
            <Route path="events/:id" element={<EventDetailPage />} />
          </Route>
          {/* Old honeypot addresses (bookmarks, shared links) keep working */}
          {LEGACY_HONEYPOT.map((p) => <Route key={p} path={`${p}/*`} element={<LegacyHoneypotRedirect />} />)}
          <Route path="merchants" element={<MerchantsPage />} />
          <Route path="merchant-traffic" element={<MerchantTrafficPage />} />
          <Route path="training-data" element={<TrainingDataPage />} />
          <Route path="settings/ml" element={<MlSettingsPage />} />
          <Route path="readiness" element={<ReadinessSitesPage />} />
          <Route path="readiness/runs" element={<ReadinessRunsPage />} />
          <Route path="readiness/runs/:id" element={<ReadinessRunPage />} />
          <Route path="readiness/requests" element={<ReadinessRequestsPage />} />
          <Route path="readiness/settings" element={<ReadinessSettingsPage />} />
          <Route path="readiness/plans" element={<ReadinessPlansPage />} />
          <Route path="test-runs" element={<TestRunsPage />} />
          <Route path="test-runs/:label" element={<TestRunPage />} />
          <Route path="merchant-traffic/visits/:id" element={<MerchantTrafficVisitPage />} />
          <Route path="merchant-traffic/orders/:id" element={<MerchantTrafficOrderPage />} />
          <Route
            path="access-log"
            element={
              <RequireSuperadmin>
                <AccessLogPage />
              </RequireSuperadmin>
            }
          />
          <Route
            path="accounts"
            element={
              <RequireSuperadmin>
                <AccountsPage />
              </RequireSuperadmin>
            }
          />
        </Route>
      </Routes>
    </AuthProvider>
  );
}
