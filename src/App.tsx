import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext.tsx';
import LoginPage from './pages/LoginPage.tsx';
import SetupPage from './pages/SetupPage.tsx';
import ForceChangePasswordPage from './pages/ForceChangePasswordPage.tsx';
import SuperAdminLayout from './pages/SuperAdminLayout.tsx';
import ClientAdminLayout from './pages/ClientAdminLayout.tsx';
import WebAppMarketplace from './pages/WebAppMarketplace.tsx';

function ProtectedSuperAdmin() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (user.role !== 'SUPER_ADMIN') return <Navigate to="/admin/dashboard" replace />;
  return <SuperAdminLayout />;
}

function ProtectedClientAdmin() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (user.role !== 'CLIENT_ADMIN') return <Navigate to="/super-admin/dashboard" replace />;
  return <ClientAdminLayout />;
}

function ProtectedPasswordChange() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <ForceChangePasswordPage />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/setup" element={<SetupPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/change-password" element={<ProtectedPasswordChange />} />
          <Route path="/super-admin/*" element={<ProtectedSuperAdmin />} />
          <Route path="/admin/*" element={<ProtectedClientAdmin />} />
          <Route path="/webapp/:slug" element={<WebAppMarketplace />} />
          <Route path="/webapp" element={<WebAppMarketplace />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
