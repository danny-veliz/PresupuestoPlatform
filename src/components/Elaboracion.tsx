// Presupuesto en elaboración: mientras Gerencia no lo fija, lo edita directo
// (sin acta) y cada cambio queda en el historial. Al fijarlo, los cambios
// pasan a ser reformas con acta.
import { useMemo, useState } from "react";
import { History, Lock, LockOpen, Pencil, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Aviso } from "@/components/comunes";
import { mensajeError, useEdiciones, useRefrescar, useReformas, type EdicionPresupuesto } from "@/hooks/useDatos";
import { supabase } from "@/integrations/supabase/client";
import { MESES_C, fechaHora, fmt, fmtN, parseNumero } from "@/lib/formato";
import { repartirEnDoce } from "@/lib/elaboracion";
import type { ModeloPresupuesto } from "@/lib/presupuesto";
import type { Ejercicio } from "@/lib/tipos";
import { cn } from "@/lib/utils";

const CLAVES = ["modelo", "ejercicios", "ediciones", "personal"];

/** Aviso del estado del presupuesto y las acciones de Gerencia (fijar / reabrir). */
export function EstadoPresupuesto({ ejercicio, esGerencia }: { ejercicio: Ejercicio; esGerencia: boolean }) {
  const refrescar = useRefrescar();
  const reformas = useReformas(ejercicio.anio);
  const [fijar, setFijar] = useState(false);
  const [reabrir, setReabrir] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const anio = ejercicio.anio;

  const ejecutar = async (fn: () => PromiseLike<{ error: unknown }>, ok: string) => {
    setEnviando(true);
    const { error } = await fn();
    setEnviando(false);
    if (error) return toast.error(mensajeError(error));
    toast.success(ok);
    setFijar(false);
    setReabrir(false);
    setMotivo("");
    await refrescar(...CLAVES, "reformas");
  };

  if (ejercicio.estado === "borrador") {
    return (
      <>
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          <Pencil className="h-5 w-5 shrink-0 text-warning" />
          <div className="min-w-[240px] flex-1">
            <p className="font-semibold">Presupuesto {anio} en elaboración</p>
            <p className="text-muted-foreground">
              {esGerencia
                ? "Puedes editar cualquier cuenta de una agencia con el lápiz (elige la agencia arriba). No hace falta acta; cada cambio queda en el historial. Cuando esté definitivo, fíjalo."
                : "Gerencia todavía lo está definiendo: los valores pueden cambiar. La comparación con lo ejecutado ya funciona."}
            </p>
          </div>
          {esGerencia && <Button onClick={() => setFijar(true)}><Lock className="mr-1.5 h-4 w-4" /> Fijar presupuesto {anio}</Button>}
        </div>
        <AlertDialog open={fijar} onOpenChange={setFijar}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>¿Fijar el presupuesto {anio}?</AlertDialogTitle>
              <AlertDialogDescription>
                Los valores actuales quedan como <b>presupuesto inicial aprobado</b>. Desde ahí, cualquier cambio será una
                reforma con su acta. Si lo fijas por error, podrás volver a elaboración mientras no haya reformas.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Todavía no</AlertDialogCancel>
              <AlertDialogAction disabled={enviando} onClick={() => void ejecutar(() => supabase.rpc("fijar_presupuesto", { _anio: anio }), `Presupuesto ${anio} fijado.`)}>
                Sí, fijarlo
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </>
    );
  }

  if (ejercicio.estado !== "aprobado") return null;
  const sinReformas = (reformas.data?.length ?? 0) === 0 && !reformas.isLoading;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <Lock className="h-4 w-4 text-primary" />
        <span>
          Presupuesto fijado{ejercicio.aprobado_at ? ` el ${fechaHora(ejercicio.aprobado_at)}` : ""}{ejercicio.aprobado_por_nombre ? ` por ${ejercicio.aprobado_por_nombre}` : ""}.
          Los cambios se hacen con una reforma y su acta.
        </span>
        {esGerencia && sinReformas && (
          <Button variant="ghost" size="sm" className="h-7" onClick={() => setReabrir(true)}><LockOpen className="mr-1.5 h-3.5 w-3.5" /> Volver a elaboración</Button>
        )}
      </div>
      <Dialog open={reabrir} onOpenChange={setReabrir}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Volver a elaboración</DialogTitle>
            <DialogDescription>El presupuesto {anio} vuelve a ser editable sin acta. Solo es posible porque todavía no tiene reformas.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="motivo-reabrir">Motivo</Label>
            <Textarea id="motivo-reabrir" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej.: se fijó antes de revisar el presupuesto de Durán" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReabrir(false)}>Cancelar</Button>
            <Button disabled={enviando || motivo.trim().length < 10}
              onClick={() => void ejecutar(() => supabase.rpc("reabrir_ejercicio", { _anio: anio, _motivo: motivo.trim() }), `El presupuesto ${anio} volvió a elaboración.`)}>
              <LockOpen className="mr-1.5 h-4 w-4" /> Volver a elaboración
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Botón del lápiz en cada cuenta. */
export function BotonEditar({ onClick, codigo }: { onClick: () => void; codigo: string }) {
  return (
    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onClick} aria-label={`Editar ${codigo}`} title="Editar esta cuenta">
      <Pencil className="h-3.5 w-3.5" />
    </Button>
  );
}

/** Edición de una cuenta de una agencia, mes a mes. */
export function EditarCuenta({ M, anio, agencia, codigo, onClose }: { M: ModeloPresupuesto; anio: number; agencia: string; codigo: string; onClose: () => void }) {
  const refrescar = useRefrescar();
  const actuales = useMemo(() => M.meses(codigo, agencia), [M, codigo, agencia]);
  // Lo que se muestra al abrir: solo se envían los meses cuyo texto cambie, así
  // los valores con más de dos decimales no se redondean sin querer.
  const iniciales = useMemo(() => actuales.map((v) => fmtN(v)), [actuales]);
  const [textos, setTextos] = useState(iniciales);
  const [total, setTotal] = useState("");
  const [nota, setNota] = useState("");
  const [guardando, setGuardando] = useState(false);

  const nuevos = textos.map((t, i) => (t === iniciales[i] ? actuales[i] : parseNumero(t)));
  const cambiados = textos.map((t, i) => t !== iniciales[i] && Math.abs(parseNumero(t) - actuales[i]) >= 0.005);
  const antes = actuales.reduce((a, b) => a + b, 0);
  const despues = nuevos.reduce((a, b) => a + b, 0);
  const dif = despues - antes;
  const ingreso = codigo[0] === "5";
  const util = M.totales(agencia).utilidad;

  const repartir = () => {
    const t = parseNumero(total);
    if (!total.trim()) return;
    setTextos(repartirEnDoce(t).map((v) => fmtN(v)));
  };

  const guardar = async () => {
    const lineas = nuevos.map((valor, i) => ({ agencia, codigo, mes: i + 1, valor })).filter((_, i) => cambiados[i]);
    if (!lineas.length) return toast.info("No cambiaste ningún valor.");
    setGuardando(true);
    const { error } = await supabase.rpc("editar_presupuesto_borrador", { _anio: anio, _nota: nota.trim() || null, _lineas: lineas });
    setGuardando(false);
    if (error) return toast.error(mensajeError(error));
    toast.success(`${codigo} de ${M.nombreAgencia(agencia)} actualizada.`);
    await refrescar(...CLAVES);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-display text-xl"><span className="font-mono text-base text-muted-foreground">{codigo}</span> {M.nombreCuenta(codigo)}</DialogTitle>
          <DialogDescription>{M.nombreAgencia(agencia)} · presupuesto {anio} en elaboración. Escribe el valor de cada mes o reparte un total anual.</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {textos.map((t, i) => (
            <div key={i} className="space-y-1">
              <Label htmlFor={`m${i}`} className="text-xs text-muted-foreground">{MESES_C[i]}</Label>
              <Input id={`m${i}`} inputMode="decimal" value={t}
                className={cn("h-9 text-right tabular-nums", cambiados[i] && "border-primary bg-primary/5 font-semibold")}
                onChange={(e) => setTextos((xs) => xs.map((x, k) => (k === i ? e.target.value : x)))} />
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-muted/30 p-3">
          <div className="space-y-1">
            <Label htmlFor="total-anual" className="text-xs">Total anual a repartir en 12 meses iguales</Label>
            <Input id="total-anual" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder={fmtN(antes)} className="h-9 w-44 text-right" />
          </div>
          <Button variant="outline" size="sm" className="h-9" onClick={repartir} disabled={!total.trim()}>Repartir</Button>
          <Button variant="ghost" size="sm" className="h-9" onClick={() => setTextos(iniciales)}>Deshacer</Button>
        </div>

        <div className="grid gap-2 text-sm sm:grid-cols-3">
          <p>Antes: <b className="tabular-nums">{fmt(antes)}</b></p>
          <p>Después: <b className="tabular-nums">{fmt(despues)}</b>
            {Math.abs(dif) >= 0.005 && <span className={cn("ml-1 text-xs", (ingreso ? dif > 0 : dif < 0) ? "text-success" : "text-destructive")}>({dif > 0 ? "+" : ""}{fmt(dif)})</span>}
          </p>
          <p>Utilidad {M.nombreAgencia(agencia)}: <b className="tabular-nums">{fmt(util + (ingreso ? dif : -dif), 0)}</b></p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="nota">Nota (opcional)</Label>
          <Input id="nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={200} placeholder="Ej.: ajuste pedido por el jefe de agencia" />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => void guardar()} disabled={guardando || !cambiados.some(Boolean)}>
            <Save className="mr-1.5 h-4 w-4" /> {guardando ? "Guardando…" : `Guardar ${cambiados.filter(Boolean).length || ""} cambio${cambiados.filter(Boolean).length === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Historial de cambios en elaboración, agrupado por guardado (misma persona, cuenta y momento). */
export function HistorialEdiciones({ M, anio, ambito }: { M: ModeloPresupuesto; anio: number; ambito: string }) {
  const { data, isLoading } = useEdiciones(anio);
  const [todos, setTodos] = useState(false);
  const grupos = useMemo(() => {
    const ags = new Set(M.ags(ambito));
    const out: { clave: string; x: EdicionPresupuesto; meses: number[]; dif: number }[] = [];
    for (const x of data ?? []) {
      if (!ags.has(x.agencia_id)) continue;
      const clave = `${x.editado_at.slice(0, 19)}|${x.editado_por_nombre}|${x.agencia_id}|${x.cuenta_codigo}|${x.nota ?? ""}`;
      const g = out.find((o) => o.clave === clave);
      if (g) {
        g.meses.push(x.mes);
        g.dif += x.despues - x.antes;
      } else out.push({ clave, x, meses: [x.mes], dif: x.despues - x.antes });
    }
    return out;
  }, [data, M, ambito]);

  if (isLoading || !grupos.length) return null;
  const visibles = todos ? grupos : grupos.slice(0, 8);
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 font-display text-lg"><History className="h-4 w-4" /> Cambios durante la elaboración</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y text-sm">
          {visibles.map(({ clave, x, meses, dif }) => (
            <li key={clave} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5">
              <span className="w-36 shrink-0 text-xs text-muted-foreground">{fechaHora(x.editado_at)}</span>
              <span className="font-medium">{x.editado_por_nombre ?? "—"}</span>
              <span className="min-w-0 flex-1 truncate">
                <span className="font-mono text-xs text-muted-foreground">{x.cuenta_codigo}</span> {M.nombreCuenta(x.cuenta_codigo)}
                <span className="text-muted-foreground"> · {M.nombreAgencia(x.agencia_id)} · {meses.length === 12 ? "todo el año" : meses.sort((a, b) => a - b).map((m) => MESES_C[m - 1]).join(", ")}</span>
                {x.nota && <span className="block text-xs text-muted-foreground">“{x.nota}”</span>}
              </span>
              <span className={cn("tabular-nums", dif > 0 ? "text-primary" : "text-warning")}>{dif > 0 ? "+" : ""}{fmt(dif)}</span>
            </li>
          ))}
        </ul>
        {grupos.length > 8 && (
          <Button variant="ghost" size="sm" className="mt-1" onClick={() => setTodos(!todos)}>{todos ? "Ver menos" : `Ver los ${grupos.length} cambios`}</Button>
        )}
      </CardContent>
    </Card>
  );
}

export function AvisoConsolidadoEdicion() {
  return <Aviso>Para editar, elige una agencia arriba: el consolidado es la suma de las tres.</Aviso>;
}
