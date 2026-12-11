import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Cargando, Encabezado, ErrorCarga } from "@/components/comunes";
import { useAuth } from "@/contexts/AuthContext";
import { mensajeError, useCatalogo } from "@/hooks/useDatos";
import { supabase } from "@/integrations/supabase/client";
import { DESCRIPCION_ROL, ETIQUETA_ROL, ROLES_ASIGNABLES, rolQueChoca } from "@/lib/modulos";
import type { AppRole, Perfil } from "@/lib/tipos";

type Usuario = Perfil & { roles: AppRole[] };

function useUsuarios() {
  return useQuery({
    queryKey: ["usuarios"],
    queryFn: async () => {
      const [p, r] = await Promise.all([
        supabase.from("profiles").select("user_id, nombre, email, agencia_id, activo").order("nombre"),
        supabase.from("user_roles").select("user_id, role"),
      ]);
      if (p.error) throw p.error;
      if (r.error) throw r.error;
      return (p.data as Perfil[]).map((x) => ({ ...x, roles: (r.data ?? []).filter((y) => y.user_id === x.user_id).map((y) => y.role as AppRole) })) as Usuario[];
    },
  });
}

export default function Usuarios() {
  const { data, isLoading, error, refetch } = useUsuarios();
  const catalogo = useCatalogo();
  const { user } = useAuth();
  const [nuevo, setNuevo] = useState(false);

  if (isLoading || catalogo.isLoading) return <Cargando />;
  if (error) return <ErrorCarga error={error} />;
  const agencias = catalogo.data?.agencias ?? [];

  const alternarRol = async (u: Usuario, rol: AppRole, activar: boolean) => {
    if (activar) {
      const choca = rolQueChoca(rol, u.roles);
      if (choca) return toast.error(`Segregación de funciones: ${ETIQUETA_ROL[rol]} y ${ETIQUETA_ROL[choca]} no pueden estar en la misma cuenta.`);
      const { error } = await supabase.from("user_roles").insert({ user_id: u.user_id, role: rol });
      if (error) return toast.error(mensajeError(error));
    } else {
      const { error } = await supabase.from("user_roles").delete().eq("user_id", u.user_id).eq("role", rol);
      if (error) return toast.error(mensajeError(error));
    }
    await refetch();
  };

  const actualizar = async (u: Usuario, cambios: Partial<Perfil>) => {
    const { error } = await supabase.from("profiles").update(cambios).eq("user_id", u.user_id);
    if (error) return toast.error(mensajeError(error));
    await refetch();
  };

  return (
    <div className="space-y-5">
      <Encabezado titulo="Usuarios y roles" descripcion="Quién entra al sistema y qué puede hacer. El rol de superadministrador se otorga directamente en la base de datos.">
        <Button onClick={() => setNuevo(true)}><UserPlus className="mr-1.5 h-4 w-4" /> Crear cuenta</Button>
      </Encabezado>

      <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2 lg:grid-cols-4">
        {ROLES_ASIGNABLES.map((r) => <p key={r}><b className="text-foreground">{ETIQUETA_ROL[r]}:</b> {DESCRIPCION_ROL[r]}</p>)}
      </div>

      <div className="space-y-2">
        {(data ?? []).map((u) => (
          <Card key={u.user_id} className={u.activo ? "" : "opacity-60"}>
            <CardContent className="flex flex-wrap items-center gap-4 p-4">
              <div className="min-w-[220px] flex-1">
                <p className="font-semibold">{u.nombre || "Sin nombre"} {u.roles.includes("superadmin") && <Badge variant="secondary" className="ml-1">Superadministrador</Badge>}</p>
                <p className="text-xs text-muted-foreground">{u.email}</p>
              </div>
              {!u.roles.includes("superadmin") && (
                <>
                  <div className="flex flex-wrap gap-3">
                    {ROLES_ASIGNABLES.map((r) => (
                      <label key={r} className="flex items-center gap-1.5 text-sm">
                        <Checkbox checked={u.roles.includes(r)} onCheckedChange={(v) => alternarRol(u, r, !!v)} />{ETIQUETA_ROL[r]}
                      </label>
                    ))}
                  </div>
                  {u.roles.includes("jefe_agencia") && (
                    <Select value={u.agencia_id ?? "_"} onValueChange={(v) => actualizar(u, { agencia_id: v === "_" ? null : v })}>
                      <SelectTrigger className="h-8 w-40"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="_">Sin agencia</SelectItem>
                        {agencias.map((a) => <SelectItem key={a.id} value={a.id}>{a.nombre}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                  {u.roles.includes("jefe_agencia") && !u.agencia_id && <span className="text-xs text-destructive">Asigna su agencia: sin ella no ve nada.</span>}
                </>
              )}
              {u.user_id !== user?.id && (
                <label className="ml-auto flex items-center gap-2 text-sm">
                  <Switch checked={u.activo} onCheckedChange={(v) => actualizar(u, { activo: v })} /> {u.activo ? "Activa" : "Desactivada"}
                </label>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {nuevo && <NuevoUsuario agencias={agencias} onClose={() => setNuevo(false)} onCreado={() => { setNuevo(false); void refetch(); }} />}
    </div>
  );
}

function NuevoUsuario({ agencias, onClose, onCreado }: { agencias: { id: string; nombre: string }[]; onClose: () => void; onCreado: () => void }) {
  const [f, setF] = useState({ nombre: "", email: "", password: "", agencia: "" });
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [enviando, setEnviando] = useState(false);

  const crear = async () => {
    if (roles.includes("jefe_agencia") && !f.agencia) return toast.error("Un jefe de agencia necesita su agencia.");
    setEnviando(true);
    const { data, error } = await supabase.functions.invoke("admin-crear-usuario", {
      body: { nombre: f.nombre, email: f.email, password: f.password, agencia: f.agencia || null, roles },
    });
    setEnviando(false);
    const msg = (data as { error?: string } | null)?.error;
    if (error || msg) return toast.error(msg ?? mensajeError(error));
    toast.success(`Cuenta creada para ${f.email}`);
    onCreado();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Crear cuenta</DialogTitle>
          <DialogDescription>La persona entra con este correo y contraseña; pídele que la cambie al primer ingreso.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="u-n">Nombre completo</Label><Input id="u-n" value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="u-e">Correo</Label><Input id="u-e" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="u-p">Contraseña inicial (mín. 8)</Label><Input id="u-p" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></div>
          <div className="space-y-1.5">
            <Label>Roles</Label>
            <div className="grid grid-cols-2 gap-2">
              {ROLES_ASIGNABLES.map((r) => (
                <label key={r} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={roles.includes(r)} onCheckedChange={(v) => {
                    if (v) {
                      const choca = rolQueChoca(r, roles);
                      if (choca) return toast.error(`${ETIQUETA_ROL[r]} y ${ETIQUETA_ROL[choca]} no pueden estar en la misma cuenta.`);
                      setRoles([...roles, r]);
                    } else setRoles(roles.filter((x) => x !== r));
                  }} />{ETIQUETA_ROL[r]}
                </label>
              ))}
            </div>
          </div>
          {roles.includes("jefe_agencia") && (
            <div className="space-y-1.5">
              <Label>Agencia</Label>
              <Select value={f.agencia} onValueChange={(v) => setF({ ...f, agencia: v })}>
                <SelectTrigger><SelectValue placeholder="Elige la agencia" /></SelectTrigger>
                <SelectContent>{agencias.map((a) => <SelectItem key={a.id} value={a.id}>{a.nombre}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={enviando || !f.nombre || !f.email || f.password.length < 8 || !roles.length} onClick={crear}>Crear cuenta</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
