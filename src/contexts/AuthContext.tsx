import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { AppRole, Perfil } from "@/lib/tipos";

interface AuthContextType {
  session: Session | null;
  user: User | null;
  roles: AppRole[];
  perfil: Perfil | null;
  loading: boolean;
  signOut: () => Promise<void>;
  hasRole: (role: AppRole) => boolean;
  /** Gerencia: aplica reformas y edita parámetros. */
  puedeReformar: boolean;
  /** Contabilidad o Gerencia: carga los reportes mensuales. */
  puedeCargar: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [estado, setEstado] = useState<{
    session: Session | null;
    roles: AppRole[];
    perfil: Perfil | null;
    loading: boolean;
  }>({ session: null, roles: [], perfil: null, loading: true });

  useEffect(() => {
    // Igual que en el sistema de nómina: sesión, roles y perfil se publican en
    // un solo estado, para que nunca haya un render con sesión y sin roles; y
    // un turno descarta respuestas viejas que lleguen tarde.
    let turnoActual = 0;

    const aplicarSesion = async (session: Session | null) => {
      const turno = ++turnoActual;
      let roles: AppRole[] = [];
      let perfil: Perfil | null = null;
      if (session?.user) {
        const [r, p] = await Promise.all([
          supabase.from("user_roles").select("role").eq("user_id", session.user.id),
          supabase.from("profiles").select("user_id, nombre, email, agencia_id, activo").eq("user_id", session.user.id).maybeSingle(),
        ]);
        roles = (r.data ?? []).map((x) => x.role as AppRole);
        perfil = (p.data as Perfil) ?? null;
        if (perfil && !perfil.activo) roles = [];
      }
      if (turno !== turnoActual) return;
      setEstado({ session, roles, perfil, loading: false });
    };

    // No async a propósito: supabase mantiene un lock mientras corre el callback.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => {
      void aplicarSesion(s);
    });
    supabase.auth.getSession().then(({ data: { session } }) => aplicarSesion(session));
    return () => subscription.unsubscribe();
  }, []);

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  // Igual que has_role() en la base. A diferencia de nómina, el superadmin acá
  // NO pasa todas las verificaciones: solo administra accesos y no opera el
  // presupuesto (segregación de funciones).
  const hasRole = (role: AppRole) => estado.roles.includes(role);

  return (
    <AuthContext.Provider
      value={{
        ...estado,
        user: estado.session?.user ?? null,
        signOut,
        hasRole,
        puedeReformar: hasRole("gerencia"),
        // El jefe de agencia carga el reporte de su agencia (la base no le deja otra).
        puedeCargar: hasRole("gerencia") || hasRole("contabilidad") || hasRole("jefe_agencia"),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth debe usarse dentro de AuthProvider");
  return context;
}
