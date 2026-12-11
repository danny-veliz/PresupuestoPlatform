import { LogOut } from "lucide-react";
import { NavLink } from "@/components/NavLink";
import { useAuth } from "@/contexts/AuthContext";
import { ETIQUETA_ROL, GRUPOS, modulosVisibles } from "@/lib/modulos";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel,
  SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar,
} from "@/components/ui/sidebar";

export function AppSidebar() {
  const { state } = useSidebar();
  const collapsed = state === "collapsed";
  const { signOut, user, roles, perfil } = useAuth();
  const visibles = modulosVisibles(roles);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="border-b border-sidebar-border px-3 py-4">
        <div className="flex items-center gap-3">
          <img src="/logoBlanco.png" alt="" className="h-9 w-9 shrink-0 object-contain" />
          {!collapsed && (
            <div className="flex min-w-0 flex-col">
              <span className="font-display text-base font-bold leading-tight text-sidebar-foreground">Los Andes Latinos</span>
              <span className="text-[11px] text-sidebar-foreground/75">Sistema de Presupuesto</span>
            </div>
          )}
        </div>
      </SidebarHeader>

      <SidebarContent>
        {GRUPOS.map((grupo) => {
          const items = visibles.filter((m) => m.grupo === grupo);
          if (!items.length) return null;
          return (
            <SidebarGroup key={grupo}>
              <SidebarGroupLabel className="text-sidebar-foreground/75">{grupo}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {items.map((m) => (
                    <SidebarMenuItem key={m.ruta}>
                      <SidebarMenuButton asChild tooltip={m.titulo}>
                        <NavLink
                          to={m.ruta}
                          end={m.ruta === "/"}
                          className="hover:bg-sidebar-accent/60"
                          activeClassName="bg-sidebar-primary text-sidebar-primary-foreground font-semibold shadow-sm"
                        >
                          <m.icono className="mr-2 h-4 w-4" />
                          {!collapsed && <span>{m.titulo}</span>}
                        </NavLink>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        })}
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border p-3">
        {!collapsed && user && (
          <div className="mb-2 min-w-0 px-1">
            <p className="truncate text-xs font-medium text-sidebar-foreground">{perfil?.nombre || user.email}</p>
            <p className="truncate text-[11px] text-sidebar-foreground/70">{roles.map((r) => ETIQUETA_ROL[r]).join(" · ")}</p>
          </div>
        )}
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton onClick={signOut} tooltip="Cerrar sesión">
              <LogOut className="mr-2 h-4 w-4" />
              {!collapsed && <span>Cerrar sesión</span>}
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
