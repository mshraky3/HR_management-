/**
 * Main App Component
 *
 * Performance Optimization: Code Splitting & Lazy Loading
 * All page components are lazy-loaded to reduce initial bundle size by 50-70%
 */
import { lazy } from "react";


import { useAuth } from "./contexts/AuthContext";
import {
  useBackendError,
} from "./contexts/BackendErrorContext";
import "./App.css";
// Load shared page CSS immediately to prevent FOUC (Flash of Unstyled Content)
// This ensures table styles are available before lazy-loaded pages render
import "./pages/TablePage.css";
import { BrowserRouter as Router, Navigate, Route, Routes } from "react-router-dom";
import { Suspense } from "react";
import { Analytics } from "@vercel/analytics/react";
import { Spinner } from "./ui/feedback.jsx";
import AppShell from "./ui/AppShell.jsx";
import { RequireAuth, RequireRole, NotFound, ROLES } from "./ui/RouteGuards.jsx";
import { ConfirmProvider } from "./ui/ConfirmProvider.jsx";
import MaintenancePage from "./pages/MaintenancePage.jsx";
import Login from "./pages/Login.jsx";
import { BackendErrorProvider } from "./contexts/BackendErrorContext.jsx";
import { AuthProvider } from "./contexts/AuthContext.jsx";
import { NotificationProvider } from "./contexts/NotificationContext.jsx";
import { reloadOnceForChunkError, takeChunkReloadRecovery } from "./utils/chunkReload.js";
import { reportChunkReloadRecovered } from "./utils/errorTracking.js";

// Login page - loaded immediately (critical for first render)

// Loading component for Suspense fallback
// This is shown while lazy-loaded components are being fetched
const PageLoading = () => (
  <div className="ui-fullpage">
    <Spinner size={36} label="جاري التحميل…" block />
  </div>
);

// Recover from stale hashed chunks after a new deployment by reloading once (utils/chunkReload.js).
const lazyRetry = (importer) =>
  lazy(async () => {
    try {
      const mod = await importer();
      try {
        const recovered = takeChunkReloadRecovery();
        if (recovered) reportChunkReloadRecovered(recovered); // logged, not mailed
      } catch { } // logging must never break a page that loaded
      return mod;
    } catch (error) {
      if (reloadOnceForChunkError(error)) {
        // The page is reloading: keep the loading spinner rather than flash (and mail) the error page
        return new Promise(() => {});
      }
      throw error; // not a chunk error, or the reload did not fix it: error boundary, alert as before
    }
  });

// Lazy load all page components (code splitting)
// These will be loaded on-demand when user navigates to each route
const Dashboard = lazyRetry(() => import("./pages/Dashboard"));
const AccountManagement = lazyRetry(() => import("./pages/AccountManagement"));
const BranchOpsAccounts = lazyRetry(() => import("./pages/BranchOpsAccounts"));
const HrAccounts = lazyRetry(() => import("./pages/HrAccounts"));
const Tools = lazyRetry(() => import("./pages/tools/Tools"));
const Branches = lazyRetry(() => import("./pages/Branches"));
const Employees = lazyRetry(() => import("./pages/Employees"));
const EmployeeDetails = lazyRetry(() => import("./pages/EmployeeDetails/index.jsx"));
const BranchDocuments = lazyRetry(() => import("./pages/BranchDocuments"));
const Reports = lazyRetry(() => import("./pages/Reports"));
const BranchDocumentsReport = lazyRetry(() => import("./pages/BranchDocumentsReport"));
const EmployeeFile = lazyRetry(() => import("./pages/EmployeeFile"));
const NotifyBranches = lazyRetry(() => import("./pages/NotifyBranches"));
const Archive = lazyRetry(() => import("./pages/Archive"));
const BranchStatistics = lazyRetry(() => import("./pages/BranchStatistics"));
const TermManagement = lazyRetry(() => import("./pages/TermManagement"));
const BranchDocumentsManagement = lazyRetry(
  () => import("./pages/BranchDocumentsManagement"),
);
const BranchInfo = lazyRetry(() => import("./pages/BranchInfo"));
const DirectContact = lazyRetry(() => import("./pages/DirectContact"));
const BranchRequests = lazyRetry(() => import("./pages/BranchRequests"));
const ManageRequests = lazyRetry(() => import("./pages/ManageRequests"));
const FixMissingDates = lazyRetry(() => import("./pages/FixMissingDates"));
const PayrollAbsenceAdmin = lazyRetry(() => import("./pages/PayrollAbsenceAdmin"));
const EmployeeStatistics = lazyRetry(() => import("./pages/EmployeeStatistics"));
const EmployeeStatisticsReport = lazyRetry(() => import("./pages/EmployeeStatisticsReport"));
const BusTransportationReport = lazyRetry(() => import("./pages/BusTransportationReport"));
const ExperienceLetters = lazyRetry(
  () => import("./pages/experience-letters/ExperienceLetters"),
);
const ExperienceCertificate = lazyRetry(
  () => import("./pages/ExperienceCertificate"),
);
const EmployeeTransfer = lazyRetry(() => import("./pages/EmployeeTransfer"));
const BusTransportation = lazyRetry(() => import("./pages/BusTransportation.jsx"));
const Suggestions = lazyRetry(() => import("./pages/Suggestions"));
const Beneficiaries = lazyRetry(() => import("./pages/Beneficiaries"));
const BeneficiariesArchive = lazyRetry(() => import("./pages/BeneficiariesArchive"));
const TestEmails = lazyRetry(() => import("./pages/TestEmails"));
const EmployeeExpiry = lazyRetry(() => import("./pages/EmployeeExpiry"));
const YearCycle = lazyRetry(() => import("./pages/YearCycle"));
const BranchArchive = lazyRetry(() => import("./pages/BranchArchive"));
const Referrals = lazyRetry(() => import("./pages/referrals/Referrals"));
// opened without signing in: the family form and the employee's card
const FamilyForm = lazyRetry(() => import("./pages/referrals/FamilyForm"));
const CardView = lazyRetry(() => import("./pages/referrals/CardView"));
const MyCard = lazyRetry(() => import("./pages/referrals/MyCard"));

// /branch-documents: operations managers get the multi-branch management screen, branch managers their own documents
const BranchDocumentsRoute = () => {
  const { isMainManager, isBranchOperationsManager } = useAuth();
  if (isMainManager()) return <Navigate to="/branches-monitoring" replace />; // head office has its own overview
  return isBranchOperationsManager() ? <BranchDocumentsManagement /> : <BranchDocuments />;
};

// /archive: the head office manages the archive, a branch manager sees who left their branch
const ArchiveRoute = () => {
  const { isMainManager } = useAuth();
  return isMainManager() ? <Archive /> : <BranchArchive />;
};

// App content component that checks for backend errors
const AppContent = () => {
  const { isBackendDown } = useBackendError();

  // Show maintenance page if backend is down
  if (isBackendDown) {
    return <MaintenancePage />;
  }

  // One shell for every role; each group of routes is limited to the roles that may open it
  // (the same lists feed the sidebar in ui/nav.config.js, and the API enforces them again).
  return (
    <Suspense fallback={<PageLoading />}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/r/:code" element={<FamilyForm />} />
        <Route path="/card/:code" element={<CardView />} />
        <Route path="/my-card" element={<MyCard />} />
        <Route path="/" element={<RootRedirect />} />

        <Route element={<RequireAuth />}>
          <Route element={<AppShell />}>
            {/* all roles */}
            <Route element={<RequireRole roles={ROLES.ALL} />}>
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/bus-transportation" element={<BusTransportation />} />
              <Route path="/branch-documents" element={<BranchDocumentsRoute />} />
            </Route>

            {/* head office + branch managers */}
            <Route element={<RequireRole roles={ROLES.MAIN_BRANCH} />}>
              <Route path="/employees" element={<Employees />} />
              <Route path="/employees/:id" element={<EmployeeDetails />} />
              <Route path="/employee-expiry" element={<EmployeeExpiry />} />
              <Route path="/employee-statistics" element={<EmployeeStatistics />} />
              <Route path="/bus-transportation-report" element={<BusTransportationReport />} />
              <Route path="/students-report" element={<BusTransportationReport />} />
              <Route path="/reports" element={<Reports />} />
              <Route path="/branch-statistics" element={<BranchStatistics />} />
              <Route path="/beneficiaries" element={<Beneficiaries />} />
              <Route path="/suggestions" element={<Suggestions />} />
              <Route path="/archive" element={<ArchiveRoute />} />
            </Route>

            <Route element={<RequireRole roles={ROLES.MAIN_BRANCH} />}>
              <Route path="/experience-letters" element={<ExperienceLetters />} />
            </Route>

            {/* branch managers only */}
            <Route element={<RequireRole roles={ROLES.BRANCH} />}>
              <Route path="/branch-info" element={<BranchInfo />} />
              <Route path="/branch-requests" element={<BranchRequests />} />
            </Route>

            {/* head office only */}
            <Route element={<RequireRole roles={ROLES.MAIN} />}>
              <Route path="/year-cycle" element={<YearCycle />} />
              <Route path="/referrals" element={<Referrals />} />
              <Route path="/employee-statistics-report" element={<EmployeeStatisticsReport />} />
              <Route path="/account-management" element={<AccountManagement />} />
              <Route path="/branch-ops-accounts" element={<BranchOpsAccounts />} />
              <Route path="/hr-accounts" element={<HrAccounts />} />
              <Route path="/tools" element={<Tools />} />
              <Route path="/branches" element={<Branches />} />
              <Route path="/employee-transfer" element={<EmployeeTransfer />} />
              <Route path="/branch-documents-report" element={<BranchDocumentsReport />} />
              <Route path="/employee-file" element={<EmployeeFile />} />
              <Route path="/experience-certificate" element={<ExperienceCertificate />} />
              <Route path="/notify-branches" element={<NotifyBranches />} />
              <Route path="/term-management" element={<TermManagement />} />
              <Route path="/branches-monitoring" element={<BranchDocumentsManagement />} />
              <Route path="/direct-contact" element={<DirectContact />} />
              <Route path="/manage-requests" element={<ManageRequests />} />
              <Route path="/fix-missing-dates" element={<FixMissingDates />} />
              <Route path="/payroll-absence-admin" element={<PayrollAbsenceAdmin />} />
              <Route path="/beneficiaries-archive" element={<BeneficiariesArchive />} />
              <Route path="/test-emails" element={<TestEmails />} />
            </Route>
          </Route>
        </Route>

        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
};

// Root redirect component - handles authentication check before redirecting
const RootRedirect = () => {
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return <PageLoading />;
  }

  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Navigate to="/login" replace />;
};

function App() {
  return (
    <BackendErrorProvider>
      <AuthProvider>
        <NotificationProvider>
          <ConfirmProvider>
            <Router>
              <AppContent />
              <Analytics />
            </Router>
          </ConfirmProvider>
        </NotificationProvider>
      </AuthProvider>
    </BackendErrorProvider>
  );
}

export default App;
