import { lazy, Suspense, useState, useEffect } from 'react';
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { useAuth } from './auth/context';
import { BillingProvider } from './account/BillingProvider';
import { CapabilityContext, capabilitiesSchema, unavailable } from './features/capabilities';
import { request } from './services/http';
import { Login } from './pages/Login';
import { Logout } from './pages/Logout';
import Home from './public/Home';

const Dashboard = lazy(async () => ({ default:(await import('./pages/Dashboard')).Dashboard }));
const ConsultationWorkspace = lazy(async () => ({ default:(await import('./pages/ConsultationWorkspace')).ConsultationWorkspace }));
const NewConsultation = lazy(async () => ({ default:(await import('./pages/NewConsultation')).NewConsultation }));
const Account = lazy(async () => ({ default:(await import('./account/Account')).Account }));
const Enroll = lazy(() => import('./pages/Enroll'));
const JoinConsultation = lazy(() => import('./devices/JoinConsultation'));
const Help = lazy(() => import('./public/Help'));

function SessionLayout() { return <AuthProvider><SessionBoundary /></AuthProvider>; }
function SessionBoundary() {
  const { loading, error, retry } = useAuth();
  if (loading) return <main className="p-8" role="status">Vérification de la session…</main>;
  if (error) return <main className="p-8"><p role="alert">{error}</p><button type="button" onClick={retry} className="mt-4 glass-action">Réessayer</button><a className="contact ml-5" href="/">Retour à l’accueil</a></main>;
  return <Outlet />;
}
function Protected() {
  const { session } = useAuth();
  const location = useLocation();
  return session ? <BillingProvider key={session.user.id}><Outlet /></BillingProvider>
    : <Navigate to="/login" state={{ from: location.pathname + location.search + (location.pathname === '/dicter' ? location.hash : '') }} replace />;
}

const router = createBrowserRouter([
  { path: '/', element: <Home/> },
  { path: '/aide', element: <Help/> },
  { element: <SessionLayout />, children: [
    { path: '/login', element: <Login /> },
    { path: '/logout', element: <Logout /> },
    { path: '/register', element: <Enroll /> },
    { path: '/recover', element: <Enroll recover /> },
    { element: <Protected />, children: [
      { path: '/dicter', element: <JoinConsultation /> },
      { path: '/app', element: <Dashboard /> },
      { path: '/account', element: <Account /> },
      { path: '/consultation/new', element: <NewConsultation /> },
      { path: '/consultation/:id', element: <ConsultationWorkspace /> },
    ] },
  ] },
  { path: '*', element: <main className="p-8"><h1>Page introuvable</h1><a href="/">Retour à l’accueil</a></main> },
]);

function App() {
  const [features, setFeatures] = useState(unavailable);
  useEffect(() => {
    const controller = new AbortController();
    request('/capabilities', capabilitiesSchema, { signal: controller.signal, timeoutMs: 5000 })
      .then(value => { if (!controller.signal.aborted) setFeatures(value); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return <CapabilityContext.Provider value={features}>
    <Suspense fallback={<p className="p-8" role="status">Chargement…</p>}><RouterProvider router={router} /></Suspense>
  </CapabilityContext.Provider>;
}
export default App;
