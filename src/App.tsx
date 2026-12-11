import { lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { EjercicioProvider } from "@/contexts/EjercicioContext";
import { AppLayout } from "@/components/AppLayout";
import { Cargando } from "@/components/comunes";
import { modulosVisibles } from "@/lib/modulos";
import Auth from "./pages/Auth";

const Panel = lazy(() => import("./pages/Panel"));
const Presupuesto = lazy(() => import("./pages/Presupuesto"));
const Reformas = lazy(() => import("./pages/Reformas"));
const NuevaReforma = lazy(() => import("./pages/NuevaReforma"));
const Colaboradores = lazy(() => import("./pages/Colaboradores"));
const CambioPersonal = lazy(() => import("./pages/CambioPersonal"));
const Ejecucion = lazy(() => import("./pages/Ejecucion"));
const CargarReporte = lazy(() => import("./pages/CargarReporte"));
const Indicadores = lazy(() => import("./pages/Indicadores"));
const Ajustes = lazy(() => import("./pages/Ajustes"));
const Usuarios = lazy(() => import("./pages/Usuarios"));
const Bitacora = lazy(() => import("./pages/Bitacora"));

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1, staleTime: 60 * 1000 } },
});

const PANTALLAS: Record<string, JSX.Element> = {
  "/": <Panel />,
  "/presupuesto": <Presupuesto />,
  "/colaboradores": <Colaboradores />,
  "/reformas": <Reformas />,
  "/ejecucion": <Ejecucion />,
  "/cargar": <CargarReporte />,
  "/indicadores": <Indicadores />,
  "/ajustes": <Ajustes />,
  "/usuarios": <Usuarios />,
  "/bitacora": <Bitacora />,
};

function AppPrivado() {
  const { session, roles, loading, signOut } = useAuth();
  if (loading) return <Cargando texto="Verificando sesión…" />;
  if (!session) return <Auth />;
  if (roles.length === 0) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <img src="/logoNormal.png" alt="" className="h-16 w-16" />
        <h1 className="font-display text-2xl font-bold">Tu cuenta todavía no tiene un rol asignado</h1>
        <p className="max-w-md text-sm text-muted-foreground">Pide al administrador del sistema que te asigne un rol (Gerencia, Contabilidad, Jefe de agencia o Auditoría).</p>
        <button className="text-sm font-medium text-primary underline" onClick={signOut}>Cerrar sesión</button>
      </div>
    );
  }
  const visibles = modulosVisibles(roles);
  const inicio = visibles[0]?.ruta ?? "/";
  return (
    <EjercicioProvider>
      <AppLayout>
        <Suspense fallback={<Cargando />}>
          <Routes>
            {visibles.map((m) => <Route key={m.ruta} path={m.ruta} element={PANTALLAS[m.ruta]} />)}
            {roles.includes("gerencia") && <Route path="/reformas/nueva" element={<NuevaReforma />} />}
            {roles.includes("gerencia") && <Route path="/colaboradores/cambio" element={<CambioPersonal />} />}
            <Route path="*" element={<Navigate to={inicio} replace />} />
          </Routes>
        </Suspense>
      </AppLayout>
    </EjercicioProvider>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <Sonner richColors position="top-right" />
          <BrowserRouter>
            <AppPrivado />
          </BrowserRouter>
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
