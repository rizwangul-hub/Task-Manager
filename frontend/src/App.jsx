import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { ToastProvider } from './context/ToastContext';
import { AuthProvider } from './context/AuthContext';
import { NotificationProvider } from './context/NotificationContext';
import { TimerProvider } from './context/TimerContext';
import ProtectedRoute from './components/navigation/ProtectedRoute';
import MainLayout from './layouts/MainLayout';
import LoginPage from './pages/LoginPage';
import UnauthorizedPage from './pages/UnauthorizedPage';
import DashboardPage from './pages/DashboardPage';
import OverviewPage from './pages/OverviewPage';
import MyWorkPage from './pages/MyWorkPage';
import TrashPage from './pages/TrashPage';
import AllTasksPage from './pages/AllTasksPage';
import ProjectsPage from './pages/ProjectsPage';
import CalendarPage from './pages/CalendarPage';
import ReportsPage from './pages/ReportsPage';
import NotificationsPage from './pages/NotificationsPage';
import SettingsPage from './pages/SettingsPage';
import NotFoundPage from './pages/NotFoundPage';
import ContactsPage from './pages/ContactsPage';
import AutomationsPage from './pages/AutomationsPage';
import WorkloadPage from './pages/WorkloadPage';
import WhatsAppInboxPage from './pages/WhatsAppInboxPage';
import ImportPage from './pages/ImportPage';
import MySettingsPage from './pages/MySettingsPage';
import { ForgotPasswordPage, SetPasswordPage } from './pages/SetPasswordPage';
import { useAuth } from './hooks/useAuth';
import { Navigate } from 'react-router-dom';

const MANAGERS = ['Admin', 'Manager'];
const managersOnly = (page, roles = MANAGERS) => <ProtectedRoute allowedRoles={roles}>{page}</ProtectedRoute>;

/** Members get their own version of a page. */
const ByRole = ({ member, manager }) => (useAuth().isEmployee ? member : manager);

function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <NotificationProvider>
          <TimerProvider>
          <BrowserRouter>
            <Routes>
              {/* Public authentication route */}
              <Route path="/login" element={<LoginPage />} />
              <Route path="/set-password" element={<SetPasswordPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/unauthorized" element={<UnauthorizedPage />} />

              {/* Protected Application Workspace */}
              <Route
                path="/"
                element={
                  <ProtectedRoute>
                    <MainLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<ByRole member={<Navigate to="/my-work" replace />} manager={<DashboardPage />} />} />
                <Route path="dashboards/:id" element={managersOnly(<DashboardPage />)} />
                <Route path="overview" element={managersOnly(<OverviewPage />)} />
                <Route path="my-work" element={<MyWorkPage />} />
                <Route path="all-tasks" element={<AllTasksPage />} />
                <Route path="whatsapp-inbox" element={managersOnly(<WhatsAppInboxPage />)} />
                <Route path="projects" element={<ProjectsPage />} />
                <Route path="import" element={managersOnly(<ImportPage />, ['Admin'])} />
                <Route path="trash" element={managersOnly(<TrashPage />)} />
                <Route path="automations" element={managersOnly(<AutomationsPage />)} />
                <Route path="workload" element={managersOnly(<WorkloadPage />)} />
                <Route path="contacts" element={managersOnly(<ContactsPage />, ['Admin'])} />
                <Route path="calendar" element={<CalendarPage />} />
                <Route path="team" element={<Navigate to="/all-tasks" replace />} />
                <Route path="reports" element={managersOnly(<ReportsPage />)} />
                <Route path="notifications" element={<NotificationsPage />} />
                <Route path="settings" element={<ByRole member={<MySettingsPage />} manager={<SettingsPage />} />} />
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Routes>
          </BrowserRouter>
          </TimerProvider>
        </NotificationProvider>
      </AuthProvider>
    </ToastProvider>
  );
}

export default App;
