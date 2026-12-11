import { useEffect, useState } from "react";
import { ListCollapse, Plus, Save, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Aviso, Cargando, Encabezado, ErrorCarga } from "@/components/comunes";
import { useEjercicio } from "@/contexts/EjercicioContext";
import { mensajeError, useCatalogo, useRefrescar } from "@/hooks/useDatos";
import { supabase } from "@/integrations/supabase/client";
import { parseNumero, fmtN } from "@/lib/formato";

export default function Ajustes() {
  const { anio, ejercicio } = useEjercicio();
  const catalogo = useCatalogo();
  const refrescar = useRefrescar();
  const [p, setP] = useState({ tolerancia: "", activos: "", patrimonio: "" });
  const [cta, setCta] = useState({ codigo: "", nombre: "", grupo: false });
  const [ag, setAg] = useState({ id: "", nombre: "", color: "#206c31", core: "" });
  const [st, setSt] = useState({ codigo: "", nombre: "" });
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!ejercicio) return;
    setP({
      tolerancia: String(ejercicio.tolerancia_pct ?? 5),
      activos: ejercicio.activos_promedio ? fmtN(Number(ejercicio.activos_promedio)) : "",
      patrimonio: ejercicio.patrimonio_promedio ? fmtN(Number(ejercicio.patrimonio_promedio)) : "",
    });
  }, [ejercicio]);

  if (catalogo.isLoading) return <Cargando />;
  if (catalogo.error) return <ErrorCarga error={catalogo.error} />;

  const guardarParametros = async () => {
    const tol = parseNumero(p.tolerancia);
    if (tol < 0 || tol > 100) return toast.error("La tolerancia debe estar entre 0 y 100 %.");
    setGuardando(true);
    const { error } = await supabase.from("ejercicios").update({
      tolerancia_pct: tol,
      activos_promedio: p.activos ? parseNumero(p.activos) : null,
      patrimonio_promedio: p.patrimonio ? parseNumero(p.patrimonio) : null,
    }).eq("anio", anio);
    setGuardando(false);
    if (error) return toast.error(mensajeError(error));
    toast.success("Parámetros guardados");
    await refrescar("ejercicios", "modelo");
  };

  const agregarCuenta = async () => {
    const codigo = cta.codigo.trim();
    if (!/^[45](\.\d+)+$/.test(codigo)) return toast.error("El código debe tener el formato del catálogo, p. ej. 4.5.07.90.05");
    if (cta.nombre.trim().length < 3) return toast.error("Escribe el nombre de la cuenta.");
    const { error } = await supabase.from("cuentas").insert({ codigo, nombre: cta.nombre.trim().toUpperCase(), es_grupo: cta.grupo });
    if (error) return toast.error(error.code === "23505" ? "Esa cuenta ya existe en el catálogo." : mensajeError(error));
    toast.success(`Cuenta ${codigo} agregada. Para darle presupuesto, registra una reforma.`);
    setCta({ codigo: "", nombre: "", grupo: false });
    await refrescar("catalogo", "modelo");
  };

  const agregarAgencia = async () => {
    const id = ag.id.trim().toLowerCase();
    if (!/^[a-z0-9_]+$/.test(id)) return toast.error("El identificador solo admite minúsculas, números y _ (p. ej. quito_sur).");
    const orden = (catalogo.data?.agencias.length ?? 0) + 1;
    const core = ag.core.trim() ? Number(ag.core) : null;
    if (core !== null && !Number.isInteger(core)) return toast.error("El código en el sistema contable es un número entero (SECUENCIALDIVISIONORGANIZACION).");
    const { error } = await supabase.from("agencias").insert({ id, nombre: ag.nombre.trim(), color: ag.color, orden, codigo_core: core });
    if (error) return toast.error(mensajeError(error));
    toast.success(`Agencia ${ag.nombre} creada.`);
    setAg({ id: "", nombre: "", color: "#206c31", core: "" });
    await refrescar("catalogo", "modelo");
  };

  const cuentas = catalogo.data?.cuentas ?? [];
  const soloTotal = cuentas.filter((c) => c.solo_total);

  const marcarSoloTotal = async (codigo: string, valor: boolean, nombre?: string) => {
    let error;
    if (valor && !cuentas.some((c) => c.codigo === codigo)) {
      ({ error } = await supabase.from("cuentas").insert({ codigo, nombre: nombre!.trim().toUpperCase(), es_grupo: true, solo_total: true }));
    } else {
      ({ error } = await supabase.from("cuentas").update({ solo_total: valor }).eq("codigo", codigo));
    }
    if (error) return toast.error(mensajeError(error));
    toast.success(valor ? `${codigo} se mostrará solo con el total.` : `${codigo} vuelve a mostrar su detalle.`);
    setSt({ codigo: "", nombre: "" });
    await refrescar("catalogo", "modelo");
  };

  const agregarSoloTotal = () => {
    const codigo = st.codigo.trim();
    if (!/^[45](\.\d+)+$/.test(codigo)) return toast.error("Escribe el código del grupo, p. ej. 5.1.03.15");
    const existente = cuentas.find((c) => c.codigo === codigo);
    if (existente && !existente.es_grupo) return toast.error(`${codigo} es una cuenta de detalle, no un grupo: elige el código del nivel superior.`);
    if (!cuentas.some((c) => !c.es_grupo && c.codigo.startsWith(codigo + "."))) return toast.error(`No hay cuentas del presupuesto debajo de ${codigo}.`);
    if (!existente && st.nombre.trim().length < 3) return toast.error(`${codigo} todavía no está en el catálogo: escribe su nombre.`);
    void marcarSoloTotal(codigo, true, st.nombre);
  };
  const nuevoGrupo = /^[45](\.\d+)+$/.test(st.codigo.trim()) && !cuentas.some((c) => c.codigo === st.codigo.trim());

  return (
    <div className="space-y-5">
      <Encabezado titulo="Parámetros" descripcion="Ajustes del seguimiento y del catálogo. Los valores del presupuesto no se editan aquí: cambian solo con reformas." />

      <Card>
        <CardHeader>
          <CardTitle className="font-display text-lg">Seguimiento del ejercicio {anio}</CardTitle>
          <CardDescription>La tolerancia define cuándo una cuenta pasa de “en tolerancia” (amarillo) a “sobregiro” (rojo).</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="tol">Tolerancia (%)</Label>
            <Input id="tol" inputMode="decimal" value={p.tolerancia} onChange={(e) => setP({ ...p, tolerancia: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="act">Activos promedio (para ROA)</Label>
            <Input id="act" inputMode="decimal" value={p.activos} onChange={(e) => setP({ ...p, activos: e.target.value })} placeholder="Opcional" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pat">Patrimonio promedio (para ROE)</Label>
            <Input id="pat" inputMode="decimal" value={p.patrimonio} onChange={(e) => setP({ ...p, patrimonio: e.target.value })} placeholder="Opcional" />
          </div>
          <div className="sm:col-span-3">
            <Button onClick={guardarParametros} disabled={guardando}><Save className="mr-1.5 h-4 w-4" /> Guardar parámetros</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="font-display text-lg">Agregar una cuenta al catálogo</CardTitle>
          <CardDescription>Para cuentas nuevas del plan de la SEPS que todavía no están en el presupuesto. Una vez creada, se le asigna valor con una reforma.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-[200px_1fr_auto_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="c-cod">Código</Label>
            <Input id="c-cod" value={cta.codigo} onChange={(e) => setCta({ ...cta, codigo: e.target.value })} placeholder="4.5.07.90.05" className="font-mono" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="c-nom">Nombre</Label>
            <Input id="c-nom" value={cta.nombre} onChange={(e) => setCta({ ...cta, nombre: e.target.value })} placeholder="Nombre de la cuenta" />
          </div>
          <label className="flex h-10 items-center gap-2 text-sm">
            <Checkbox checked={cta.grupo} onCheckedChange={(v) => setCta({ ...cta, grupo: !!v })} /> Es grupo (solo totaliza)
          </label>
          <Button onClick={agregarCuenta}><Plus className="mr-1.5 h-4 w-4" /> Agregar</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="font-display text-lg">Cuentas que se muestran solo con el total</CardTitle>
          <CardDescription>
            Para grupos donde no hace falta ver cada subcuenta (p. ej. 5.1.03.15 Mantenidas hasta el vencimiento, con una línea por cooperativa).
            En pantallas y Excel salen en una sola línea; en pantalla se puede abrir el detalle con un clic. El presupuesto y lo ejecutado no cambian.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {soloTotal.length ? (
            <div className="flex flex-wrap gap-2">
              {soloTotal.map((c) => (
                <span key={c.codigo} className="inline-flex items-center gap-2 rounded-full border bg-muted/40 py-1 pl-3 pr-1 text-sm">
                  <ListCollapse className="h-3.5 w-3.5 text-primary" />
                  <span className="font-mono text-xs">{c.codigo}</span> {c.nombre}
                  <Button variant="ghost" size="icon" className="h-6 w-6" title="Volver a mostrar el detalle" onClick={() => void marcarSoloTotal(c.codigo, false)}><X className="h-3.5 w-3.5" /></Button>
                </span>
              ))}
            </div>
          ) : <p className="text-sm text-muted-foreground">Ninguna: se muestra todo el detalle.</p>}
          <div className="grid gap-4 sm:grid-cols-[200px_1fr_auto] sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="st-cod">Código del grupo</Label>
              <Input id="st-cod" value={st.codigo} onChange={(e) => setSt({ ...st, codigo: e.target.value })} placeholder="5.1.03.15" className="font-mono" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="st-nom">Nombre {nuevoGrupo ? "" : <span className="text-muted-foreground">(ya está en el catálogo)</span>}</Label>
              <Input id="st-nom" disabled={!nuevoGrupo} value={st.nombre} onChange={(e) => setSt({ ...st, nombre: e.target.value })} placeholder="Nombre del grupo" />
            </div>
            <Button onClick={agregarSoloTotal}><ListCollapse className="mr-1.5 h-4 w-4" /> Mostrar solo el total</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="font-display text-lg">Agencias</CardTitle>
          <CardDescription>Una agencia nueva empieza sin presupuesto; se le asigna con reformas o con la carga del presupuesto del año siguiente.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {catalogo.data?.agencias.map((a) => (
              <span key={a.id} className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: a.color }} />{a.nombre}
                <span className="font-mono text-xs text-muted-foreground">{a.id}</span>
                {a.codigo_core != null && <span className="text-xs text-muted-foreground" title="Código de la agencia en el sistema contable">core {a.codigo_core}</span>}
              </span>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-[180px_1fr_140px_120px_auto] sm:items-end">
            <div className="space-y-1.5"><Label htmlFor="a-id">Identificador</Label><Input id="a-id" value={ag.id} onChange={(e) => setAg({ ...ag, id: e.target.value })} placeholder="quito_sur" className="font-mono" /></div>
            <div className="space-y-1.5"><Label htmlFor="a-nom">Nombre</Label><Input id="a-nom" value={ag.nombre} onChange={(e) => setAg({ ...ag, nombre: e.target.value })} placeholder="Quito Sur" /></div>
            <div className="space-y-1.5"><Label htmlFor="a-core">Código en el core</Label><Input id="a-core" inputMode="numeric" value={ag.core} onChange={(e) => setAg({ ...ag, core: e.target.value })} placeholder="Opcional" title="SECUENCIALDIVISIONORGANIZACION (lo da TI)" /></div>
            <div className="space-y-1.5"><Label htmlFor="a-col">Color</Label><Input id="a-col" type="color" value={ag.color} onChange={(e) => setAg({ ...ag, color: e.target.value })} className="h-10 p-1" /></div>
            <Button variant="outline" disabled={!ag.id || ag.nombre.trim().length < 3} onClick={agregarAgencia}><Plus className="mr-1.5 h-4 w-4" /> Crear agencia</Button>
          </div>
          <Aviso>Los jefes de agencia se vinculan a su agencia desde “Usuarios y roles” (lo hace el superadministrador).</Aviso>
        </CardContent>
      </Card>
    </div>
  );
}
