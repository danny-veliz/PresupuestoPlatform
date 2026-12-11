import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Cargando, Encabezado, ErrorCarga, Vacio } from "@/components/comunes";
import { supabase } from "@/integrations/supabase/client";
import { fechaHora } from "@/lib/formato";

const OBJETOS: Record<string, string> = {
  reformas: "Reformas",
  ejecucion_cargas: "Cargas de ejecución",
  ejercicios: "Parámetros del ejercicio",
  cuentas: "Catálogo de cuentas",
  agencias: "Agencias",
  user_roles: "Roles",
  profiles: "Perfiles",
  exportar_presupuesto_excel: "Exportó presupuesto",
  exportar_ejecucion_excel: "Exportó ejecución",
  descargar_acta: "Descargó acta",
  descargar_reporte: "Descargó reporte",
};
const OPERACION: Record<string, string> = { INSERT: "Creó", UPDATE: "Modificó", DELETE: "Eliminó", ACCION: "Acción" };
const POR_PAGINA = 50;

interface Registro {
  id: number;
  ocurrido_at: string;
  usuario_email: string | null;
  ip: string | null;
  objeto: string;
  operacion: string;
  registro_id: string | null;
  cambios: Record<string, unknown> | null;
}

function resumen(r: Registro): string {
  const c = r.cambios ?? {};
  if (r.operacion === "UPDATE") {
    return Object.entries(c)
      .map(([k, v]) => {
        const x = v as { antes: unknown; despues: unknown };
        return `${k}: ${JSON.stringify(x.antes)} → ${JSON.stringify(x.despues)}`;
      })
      .join(" · ");
  }
  if (r.objeto === "reformas") return `N.º ${c.numero} · ${c.descripcion} · acta ${c.acta_numero}`;
  if (r.objeto === "ejecucion_cargas") return `${c.agencia_id} · mes ${c.mes} · ${c.archivo_nombre}`;
  if (r.objeto === "user_roles") return `rol ${c.role}`;
  return Object.entries(c).slice(0, 4).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · ");
}

export default function Bitacora() {
  const [pagina, setPagina] = useState(0);
  const [objeto, setObjeto] = useState("todos");
  const { data, isLoading, error } = useQuery({
    queryKey: ["bitacora", pagina, objeto],
    queryFn: async () => {
      let q = supabase.from("bitacora_auditoria").select("*", { count: "exact" }).order("id", { ascending: false })
        .range(pagina * POR_PAGINA, pagina * POR_PAGINA + POR_PAGINA - 1);
      if (objeto !== "todos") q = q.eq("objeto", objeto);
      const { data, error, count } = await q;
      if (error) throw error;
      return { filas: data as Registro[], total: count ?? 0 };
    },
  });

  return (
    <div className="space-y-5">
      <Encabezado titulo="Bitácora" descripcion="Registro inalterable de quién cambió qué y cuándo. Nadie puede editarlo ni borrarlo, ni siquiera el administrador.">
        <Select value={objeto} onValueChange={(v) => { setObjeto(v); setPagina(0); }}>
          <SelectTrigger className="w-60"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todo</SelectItem>
            {Object.entries(OBJETOS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>
      </Encabezado>
      {isLoading ? <Cargando /> : error ? <ErrorCarga error={error} /> : !data?.filas.length ? <Vacio titulo="Sin registros" /> : (
        <>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
                <tr><th className="px-3 py-2 text-left">Fecha</th><th className="px-3 py-2 text-left">Usuario</th><th className="px-3 py-2 text-left">Qué</th><th className="px-3 py-2 text-left">Detalle</th></tr>
              </thead>
              <tbody>
                {data.filas.map((r) => (
                  <tr key={r.id} className="border-t align-top">
                    <td className="whitespace-nowrap px-3 py-2 text-xs">{fechaHora(r.ocurrido_at)}</td>
                    <td className="px-3 py-2 text-xs">{r.usuario_email ?? "Sistema"}{r.ip && <span className="block text-muted-foreground">{r.ip}</span>}</td>
                    <td className="whitespace-nowrap px-3 py-2"><Badge variant="outline">{OPERACION[r.operacion] ?? r.operacion}</Badge> <span className="text-xs">{OBJETOS[r.objeto] ?? r.objeto}</span></td>
                    <td className="max-w-[560px] px-3 py-2 text-xs text-muted-foreground"><span className="line-clamp-2 break-all" title={JSON.stringify(r.cambios)}>{resumen(r)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-end gap-2 text-sm">
            <span className="text-muted-foreground">{pagina * POR_PAGINA + 1}–{Math.min((pagina + 1) * POR_PAGINA, data.total)} de {data.total}</span>
            <Button variant="outline" size="icon" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)} aria-label="Anterior"><ChevronLeft className="h-4 w-4" /></Button>
            <Button variant="outline" size="icon" disabled={(pagina + 1) * POR_PAGINA >= data.total} onClick={() => setPagina(pagina + 1)} aria-label="Siguiente"><ChevronRight className="h-4 w-4" /></Button>
          </div>
        </>
      )}
    </div>
  );
}
