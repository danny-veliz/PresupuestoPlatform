import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowLeftRight, FileText, Paperclip, Plus, Scale, SlidersHorizontal, Undo2, Users } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Aviso, Cargando, Encabezado, ErrorCarga, Vacio } from "@/components/comunes";
import { useAuth } from "@/contexts/AuthContext";
import { useEjercicio } from "@/contexts/EjercicioContext";
import { mensajeError, useModelo, useReformas, useRefrescar, type ReformaConLineas } from "@/hooks/useDatos";
import { supabase } from "@/integrations/supabase/client";
import { MESES, MESES_C, fechaCorta, fechaHora, fmt, ordenCodigo } from "@/lib/formato";
import { impactoLineas, type ModeloPresupuesto } from "@/lib/presupuesto";
import { cn } from "@/lib/utils";

export const TIPO_REFORMA = {
  ajuste: { nombre: "Ajuste de cuenta", icono: SlidersHorizontal, texto: "Sube o baja el presupuesto de una o varias cuentas." },
  traspaso: { nombre: "Traspaso", icono: ArrowLeftRight, texto: "Mueve dinero de una cuenta o agencia a otra; el total no cambia." },
} as const;

export async function abrirActa(path: string, nombre: string) {
  const { data, error } = await supabase.storage.from("actas").createSignedUrl(path, 120);
  if (error || !data) return toast.error("No se pudo abrir el acta: " + mensajeError(error));
  void supabase.rpc("registrar_evento_auditoria", { _accion: "descargar_acta", _detalle: { path, nombre } });
  window.open(data.signedUrl, "_blank", "noopener");
}

export default function Reformas() {
  const { anio, ejercicio } = useEjercicio();
  const modelo = useModelo(anio);
  const { data: reformas, isLoading, error } = useReformas(anio);
  const { puedeReformar } = useAuth();
  const [detalle, setDetalle] = useState<ReformaConLineas | null>(null);

  if (isLoading || modelo.isLoading) return <Cargando />;
  if (error || modelo.error) return <ErrorCarga error={error || modelo.error} />;
  const M = modelo.data!.modelo;
  const lista = reformas ?? [];
  const ultimaAplicada = lista.find((r) => r.estado === "aplicada");
  const aplicadas = lista.filter((r) => r.estado === "aplicada");
  const neto = impactoLineas(aplicadas.flatMap((r) => r.lineas));

  return (
    <div className="space-y-5">
      <Encabezado
        titulo="Reformas y actas"
        descripcion="Todo cambio al presupuesto aprobado queda registrado aquí con el acta que lo autoriza, quién lo aplicó y los valores antes y después."
      >
        {puedeReformar && ejercicio?.estado === "aprobado" && (
          <Button asChild><Link to="/reformas/nueva"><Plus className="mr-1.5 h-4 w-4" /> Nueva reforma</Link></Button>
        )}
      </Encabezado>

      {ejercicio?.estado === "borrador" && (
        <Aviso>
          El presupuesto {anio} está <b>en elaboración</b>: Gerencia lo edita directo desde <Link to="/presupuesto" className="underline">Presupuesto</Link>, sin acta,
          y esos cambios quedan en el historial de esa pantalla. Las reformas con acta empiezan cuando se fija.
        </Aviso>
      )}

      {aplicadas.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          <ResumenNeto titulo="Reformas aplicadas" valor={String(aplicadas.length)} />
          <ResumenNeto titulo="Efecto en gastos" valor={`${neto.gas >= 0 ? "+" : ""}${fmt(neto.gas)}`} />
          <ResumenNeto titulo="Efecto en la utilidad" valor={`${neto.utilidad >= 0 ? "+" : ""}${fmt(neto.utilidad)}`} malo={neto.utilidad < 0} />
        </div>
      )}

      {lista.length === 0 ? (
        <Vacio icono={Scale} titulo="Sin reformas">
          El presupuesto {anio} se mantiene tal como lo aprobó la Asamblea.
          {puedeReformar && " Para cambiarlo, registra una reforma con el acta de aprobación."}
        </Vacio>
      ) : (
        <div className="space-y-2">
          {lista.map((r) => {
            const imp = impactoLineas(r.lineas);
            const T = TIPO_REFORMA[r.tipo];
            const ags = [...new Set(r.lineas.map((l) => M.nombreAgencia(l.agencia_id)))];
            const ctas = new Set(r.lineas.map((l) => l.cuenta_codigo)).size;
            return (
              <Card key={r.id} className={cn("cursor-pointer transition hover:border-primary hover:shadow-sm", r.estado === "anulada" && "opacity-70")} onClick={() => setDetalle(r)}>
                <CardContent className="flex flex-wrap items-center gap-4 p-4">
                  <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg bg-accent text-primary">
                    <span className="text-[10px] font-medium leading-none">N.º</span>
                    <span className="font-display text-lg font-bold leading-none">{r.numero}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className={cn("font-semibold", r.estado === "anulada" && "line-through")}>{r.descripcion}</p>
                      <Badge variant="outline" className="gap-1"><T.icono className="h-3 w-3" />{T.nombre}</Badge>
                      {r.estado === "anulada" && <Badge variant="destructive">Anulada</Badge>}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {r.acta_organo} · Acta {r.acta_numero} del {fechaCorta(r.acta_fecha)} · {ags.join(", ")} · {ctas} cuenta{ctas > 1 ? "s" : ""}
                    </p>
                  </div>
                  <div className="text-right text-sm">
                    <p className={cn("font-semibold tabular-nums", imp.utilidad < 0 ? "text-destructive" : imp.utilidad > 0 ? "text-success" : "text-muted-foreground")}>
                      {Math.abs(imp.utilidad) < 0.005 ? "Utilidad sin cambio" : `Utilidad ${imp.utilidad > 0 ? "+" : ""}${fmt(imp.utilidad)}`}
                    </p>
                    <p className="text-xs text-muted-foreground">{r.creado_por_nombre} · {fechaCorta(r.creado_at)}</p>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {detalle && (
        <DetalleReforma
          reforma={detalle}
          modelo={M}
          puedeAnular={puedeReformar && detalle.id === ultimaAplicada?.id && ejercicio?.estado === "aprobado"}
          onClose={() => setDetalle(null)}
        />
      )}
    </div>
  );
}

function ResumenNeto({ titulo, valor, malo }: { titulo: string; valor: string; malo?: boolean }) {
  return (
    <div className="rounded-lg border bg-card px-4 py-3">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{titulo}</p>
      <p className={cn("font-display text-xl font-bold tabular-nums", malo && "text-destructive")}>{valor}</p>
    </div>
  );
}

function DetalleReforma({ reforma: r, modelo: M, puedeAnular, onClose }: { reforma: ReformaConLineas; modelo: ModeloPresupuesto; puedeAnular: boolean; onClose: () => void }) {
  const refrescar = useRefrescar();
  const [anulando, setAnulando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const imp = impactoLineas(r.lineas);

  // Una fila por agencia y cuenta, con los meses que cambiaron.
  const grupos = useMemo(() => {
    const g = new Map<string, { agencia: string; cuenta: string; meses: { mes: number; antes: number; despues: number }[] }>();
    for (const l of r.lineas) {
      const k = `${l.agencia_id}|${l.cuenta_codigo}`;
      const x = g.get(k) ?? { agencia: l.agencia_id, cuenta: l.cuenta_codigo, meses: [] };
      x.meses.push({ mes: l.mes, antes: l.antes, despues: l.despues });
      g.set(k, x);
    }
    return [...g.values()].sort((a, b) => a.agencia.localeCompare(b.agencia) || ordenCodigo(a.cuenta, b.cuenta));
  }, [r]);

  const anular = async () => {
    setEnviando(true);
    const { error } = await supabase.rpc("anular_reforma", { _id: r.id, _motivo: motivo });
    setEnviando(false);
    if (error) return toast.error(mensajeError(error));
    toast.success(`Reforma N.º ${r.numero} anulada: el presupuesto volvió a sus valores anteriores.`);
    await refrescar("reformas", "modelo", "personal", "reforma_personal");
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">Reforma N.º {r.numero}: {r.descripcion}</DialogTitle>
          <DialogDescription>{TIPO_REFORMA[r.tipo].nombre} · aplicada por {r.creado_por_nombre} el {fechaHora(r.creado_at)}</DialogDescription>
        </DialogHeader>

        {r.estado === "anulada" && (
          <Aviso tono="mal">
            <b>Anulada</b> por {r.anulado_por_nombre} el {fechaHora(r.anulado_at)}. Motivo: {r.motivo_anulacion}
          </Aviso>
        )}

        <div className="grid gap-3 rounded-lg border bg-muted/30 p-4 text-sm sm:grid-cols-2">
          <div><p className="text-xs text-muted-foreground">Aprobada por</p><p className="font-medium">{r.acta_organo}</p></div>
          <div><p className="text-xs text-muted-foreground">Acta</p><p className="font-medium">N.º {r.acta_numero} del {fechaCorta(r.acta_fecha)}</p></div>
          <div className="sm:col-span-2"><p className="text-xs text-muted-foreground">Motivo</p><p>{r.motivo}</p></div>
          <div className="sm:col-span-2">
            <Button variant="outline" size="sm" onClick={() => abrirActa(r.acta_archivo_path, r.acta_archivo_nombre)}>
              <Paperclip className="mr-1.5 h-4 w-4" /> {r.acta_archivo_nombre}
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center text-sm">
          <div className="rounded-lg border p-2"><p className="text-xs text-muted-foreground">Ingresos</p><p className="font-semibold tabular-nums">{imp.ing >= 0 ? "+" : ""}{fmt(imp.ing)}</p></div>
          <div className="rounded-lg border p-2"><p className="text-xs text-muted-foreground">Gastos</p><p className="font-semibold tabular-nums">{imp.gas >= 0 ? "+" : ""}{fmt(imp.gas)}</p></div>
          <div className="rounded-lg border p-2"><p className="text-xs text-muted-foreground">Utilidad</p><p className={cn("font-semibold tabular-nums", imp.utilidad < 0 && "text-destructive")}>{imp.utilidad >= 0 ? "+" : ""}{fmt(imp.utilidad)}</p></div>
        </div>

        <CambiosPersonal reformaId={r.id} modelo={M} />

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
              <tr><th className="px-3 py-2 text-left">Agencia · cuenta</th><th className="px-3 py-2 text-left">Meses</th><th className="px-3 py-2 text-right">Antes</th><th className="px-3 py-2 text-right">Después</th><th className="px-3 py-2 text-right">Cambio</th></tr>
            </thead>
            <tbody>
              {grupos.map((g) => {
                const a = g.meses.reduce((s, m) => s + m.antes, 0);
                const d = g.meses.reduce((s, m) => s + m.despues, 0);
                return (
                  <tr key={g.agencia + g.cuenta} className="border-t">
                    <td className="px-3 py-2">
                      <p className="font-medium">{M.nombreCuenta(g.cuenta)}</p>
                      <p className="text-xs text-muted-foreground">{M.nombreAgencia(g.agencia)} · <span className="font-mono">{g.cuenta}</span></p>
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{g.meses.map((m) => MESES_C[m.mes - 1]).join(", ")}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(a)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(d)}</td>
                    <td className={cn("px-3 py-2 text-right font-semibold tabular-nums", d - a < 0 ? "text-warning" : "text-primary")}>{d - a > 0 ? "+" : ""}{fmt(d - a)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {anulando && (
          <div className="space-y-2 rounded-lg border border-destructive/40 p-3">
            <Label htmlFor="motivo-anula">¿Por qué se anula? <span className="text-destructive">*</span></Label>
            <Textarea id="motivo-anula" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej.: la Asamblea revocó la resolución en el acta N.º …" />
            <p className="text-xs text-muted-foreground">Las cuentas vuelven exactamente a los valores que tenían antes de esta reforma. La reforma queda en el historial como anulada.</p>
          </div>
        )}

        <DialogFooter className="gap-2">
          {puedeAnular && !anulando && (
            <Button variant="outline" className="text-destructive" onClick={() => setAnulando(true)}><Undo2 className="mr-1.5 h-4 w-4" /> Anular reforma</Button>
          )}
          {anulando && (
            <>
              <Button variant="ghost" onClick={() => setAnulando(false)}>Cancelar</Button>
              <Button variant="destructive" disabled={motivo.trim().length < 10 || enviando} onClick={anular}>Confirmar anulación</Button>
            </>
          )}
          {!anulando && <Button onClick={onClose}><FileText className="mr-1.5 h-4 w-4" /> Cerrar</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const ACCION_PERSONAL: Record<string, string> = { nuevo: "Ingreso", modificar: "Cambio", baja: "Baja", parametros: "Fórmulas del año" };

/** Si la reforma vino de un cambio de personal, muestra a quién afectó (RLS: solo quien puede ver sueldos). */
function CambiosPersonal({ reformaId, modelo: M }: { reformaId: string; modelo: ModeloPresupuesto }) {
  const { data } = useQuery({
    queryKey: ["reforma_personal", reformaId],
    queryFn: async () => {
      const { data, error } = await supabase.from("reforma_personal").select("accion, antes, despues").eq("reforma_id", reformaId).order("id");
      if (error) throw error;
      return (data ?? []) as { accion: string; antes: Record<string, unknown> | null; despues: Record<string, unknown> | null }[];
    },
  });
  if (!data?.length) return null;
  const detalle = (x: (typeof data)[number]) => {
    const a = x.antes ?? {};
    const d = x.despues ?? {};
    if (x.accion === "parametros") return "Cambio de porcentajes o sueldo básico del año";
    const partes: string[] = [];
    if (x.accion === "nuevo") partes.push(`${M.nombreAgencia(String(d.agencia_id))}, sueldo ${fmt(Number(d.sueldo_base))}, desde ${MESES[Number(d.mes_ingreso) - 1].toLowerCase()}`);
    if (x.accion === "baja") partes.push(d.activo === false ? "sale del presupuesto todo el año" : `hasta ${MESES[Number(d.mes_salida) - 1].toLowerCase()}`);
    if (x.accion === "modificar") {
      if (a.sueldo_base !== d.sueldo_base) partes.push(`sueldo ${fmt(Number(a.sueldo_base))} → ${fmt(Number(d.sueldo_base))}`);
      if (a.agencia_id !== d.agencia_id) partes.push(`traslado ${M.nombreAgencia(String(a.agencia_id))} → ${M.nombreAgencia(String(d.agencia_id))}`);
      if (a.mes_ingreso !== d.mes_ingreso || a.mes_salida !== d.mes_salida) partes.push("cambia el período");
      if (a.comisiones !== d.comisiones || a.horas_extras !== d.horas_extras || a.sueldo_basico !== d.sueldo_basico) partes.push("ajusta valores propios");
    }
    return partes.join(" · ");
  };
  return (
    <div className="rounded-lg border p-3 text-sm">
      <p className="mb-2 flex items-center gap-2 font-semibold"><Users className="h-4 w-4 text-primary" /> Cambios de personal</p>
      <ul className="space-y-1">
        {data.map((x, i) => (
          <li key={i} className="flex gap-2">
            <span className="w-28 shrink-0 text-muted-foreground">{ACCION_PERSONAL[x.accion]}</span>
            <span><b>{x.accion === "parametros" ? "" : String((x.despues ?? x.antes)?.nombre ?? "")}</b> {detalle(x)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
