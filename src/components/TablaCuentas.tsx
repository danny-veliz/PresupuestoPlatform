// Tabla jerárquica del plan de cuentas: sección (Ingresos/Gastos) → grupo
// (4.5) → subgrupo (4.5.01) → cuenta. Las filas de grupo suman sus cuentas;
// las columnas derivadas (%, semáforo) se calculan sobre esas sumas.
// Los grupos marcados "solo total" (p. ej. 5.1.03.15) empiezan cerrados: se ve
// una sola línea y el detalle se abre con un clic.
import { Fragment, ReactNode, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { normalizar, ordenCodigo, fmt } from "@/lib/formato";
import { nivelesDe, type ModeloPresupuesto } from "@/lib/presupuesto";

export interface Columna {
  id: string;
  titulo: ReactNode;
  /** Valor de una cuenta: las filas de grupo lo suman. */
  valor?: (codigo: string) => number;
  /** Valor calculado con las sumas de la fila (p. ej. % de ejecución). */
  derivar?: (sumas: Record<string, number>, fila: FilaInfo) => ReactNode;
  /** Formato de un valor sumado (por defecto, monto sin símbolo). */
  formato?: (v: number, fila: FilaInfo) => ReactNode;
  /** Se excluye de la fila "Resultado". */
  sinResultado?: boolean;
  className?: string;
}

export interface FilaInfo {
  codigo: string | null;
  nivel: "seccion" | "grupo" | "subgrupo" | "cuenta" | "resultado";
  /** "5" o "4" (para saber si es ingreso o gasto). */
  seccion: string;
}

/** Fondo de las filas padre por profundidad: del verde oscuro institucional
 *  (#154A22) al verde rector (#206C31) y dos pasos algo más claros, todos con
 *  contraste suficiente para letra blanca. */
const FONDO_NIVEL = [
  "[&>td]:!bg-[#154a22]", // Ingresos / Gastos
  "[&>td]:!bg-[#206c31]", // grupo (5.1, 4.5…)
  "[&>td]:!bg-[#2f7d40]", // subgrupo (4.5.01…)
  "[&>td]:!bg-[#3f8a4f]", // sub-subgrupo
];

interface Nodo {
  codigo: string;
  hijos: Nodo[];
  hojas: string[];
}

export function TablaCuentas({
  modelo, codigos, columnas, busqueda = "", conResultado = true, accionCuenta, claseCuenta, etiquetaPrimera = "Cuenta",
}: {
  modelo: ModeloPresupuesto;
  codigos: string[];
  columnas: Columna[];
  busqueda?: string;
  conResultado?: boolean;
  /** Botón o enlace al final de cada fila de cuenta. */
  accionCuenta?: (codigo: string) => ReactNode;
  claseCuenta?: (codigo: string) => string | undefined;
  etiquetaPrimera?: string;
}) {
  const [cerrados, setCerrados] = useState<Set<string>>(new Set());
  const [abiertosSolo, setAbiertosSolo] = useState<Set<string>>(new Set());
  const esSoloTotal = (c: string) => !!modelo.cuenta.get(c)?.solo_total;

  const filtrados = useMemo(() => {
    const q = normalizar(busqueda);
    if (!q) return codigos;
    return codigos.filter((c) => c.startsWith(q) || normalizar(modelo.nombreCuenta(c)).includes(q));
  }, [codigos, busqueda, modelo]);

  // Árbol con los niveles que existen en el catálogo (un subgrupo sin nombre se omite).
  const raices = useMemo(() => {
    const nodos = new Map<string, Nodo>();
    const raiz: Nodo[] = [];
    const nodo = (codigo: string, padre: Nodo | null) => {
      let n = nodos.get(codigo);
      if (!n) {
        n = { codigo, hijos: [], hojas: [] };
        nodos.set(codigo, n);
        (padre ? padre.hijos : raiz).push(n);
      }
      return n;
    };
    for (const c of filtrados) {
      let padre: Nodo | null = null;
      for (const nivel of nivelesDe(c).filter((n) => n.length === 1 || modelo.cuenta.get(n)?.es_grupo)) {
        padre = nodo(nivel, padre);
      }
      padre?.hojas.push(c);
    }
    const ordenar = (ns: Nodo[]) => {
      ns.sort((a, b) => (a.codigo.length === 1 && b.codigo.length === 1 ? b.codigo.localeCompare(a.codigo) : ordenCodigo(a.codigo, b.codigo)));
      ns.forEach((n) => { n.hojas.sort(ordenCodigo); ordenar(n.hijos); });
    };
    ordenar(raiz);
    return raiz;
  }, [filtrados, modelo]);

  const sumar = (hojas: string[]) => {
    const s: Record<string, number> = {};
    for (const col of columnas) if (col.valor) s[col.id] = hojas.reduce((a, c) => a + col.valor!(c), 0);
    return s;
  };
  const hojasDe = (n: Nodo): string[] => [...n.hojas, ...n.hijos.flatMap(hojasDe)];

  const celdas = (sumas: Record<string, number>, fila: FilaInfo) =>
    columnas.map((col) => (
      <td key={col.id} className={cn("whitespace-nowrap px-3 py-1.5 text-right tabular-nums", col.className)}>
        {fila.nivel === "resultado" && col.sinResultado
          ? null
          : col.derivar
            ? col.derivar(sumas, fila)
            : col.formato
              ? col.formato(sumas[col.id] ?? 0, fila)
              : fmt(sumas[col.id] ?? 0)}
      </td>
    ));

  const alternar = (c: string) =>
    (esSoloTotal(c) ? setAbiertosSolo : setCerrados)((prev) => {
      const s = new Set(prev);
      if (s.has(c)) s.delete(c);
      else s.add(c);
      return s;
    });

  const filaCuenta = (c: string, prof: number, seccion: string) => (
    <tr key={c} className={cn("border-b hover:bg-accent/50", claseCuenta?.(c))}>
      <td className="sticky left-0 z-[1] bg-card px-3 py-1.5" style={{ paddingLeft: 30 + prof * 16 }}>
        <span className="flex min-w-0 items-center gap-2">
          <span className="font-mono text-xs text-muted-foreground">{c}</span>
          <span className="truncate" title={modelo.nombreCuenta(c)}>{modelo.nombreCuenta(c)}</span>
        </span>
      </td>
      {celdas(sumar([c]), { codigo: c, nivel: "cuenta", seccion })}
      {accionCuenta && <td className="px-2 py-1 text-right">{accionCuenta(c)}</td>}
    </tr>
  );

  const render = (n: Nodo, prof: number): ReactNode => {
    const seccion = n.codigo[0];
    const nivel: FilaInfo["nivel"] = prof === 0 ? "seccion" : prof === 1 ? "grupo" : "subgrupo";
    const solo = esSoloTotal(n.codigo);
    const abierto = !!busqueda || (solo ? abiertosSolo.has(n.codigo) : !cerrados.has(n.codigo));
    const nombre = modelo.cuenta.get(n.codigo)?.nombre ?? n.codigo;
    return (
      <Fragment key={n.codigo}>
        <tr
          // Filas padre: verde con letras blancas en negrita, un tono más claro por
          // nivel (padre → subpadre → sub-subpadre). Se fuerza el blanco en las
          // celdas (incluso valores con color propio) y el fondo en cada celda
          // para tapar el resaltado de columnas como "Total" o "Vigente".
          className={cn(
            "cursor-pointer select-none border-b border-white/15 font-bold text-white",
            "[&_*]:!text-white hover:[&>td]:brightness-110",
            FONDO_NIVEL[Math.min(prof, FONDO_NIVEL.length - 1)],
          )}
          onClick={() => alternar(n.codigo)}
        >
          <td className="sticky left-0 z-[1] bg-inherit px-3 py-1.5" style={{ paddingLeft: 12 + prof * 16 }}>
            <span className="flex items-center gap-1.5">
              {abierto ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
              {nivel !== "seccion" && <span className="font-mono text-xs">{n.codigo}</span>}
              <span className="truncate">{nombre}</span>
              {solo && !abierto && <span className="shrink-0 rounded bg-white/20 px-1.5 text-[10px] font-normal" title="Gerencia lo muestra solo con el total. Clic para ver el detalle.">{hojasDe(n).length} cuentas</span>}
            </span>
          </td>
          {celdas(sumar(hojasDe(n)), { codigo: n.codigo, nivel, seccion })}
          {accionCuenta && <td />}
        </tr>
        {abierto &&
          // Subgrupos y cuentas intercalados por código: 5.1.01.10.10 va antes
          // que el grupo 5.1.03.15, aunque uno sea cuenta y el otro grupo.
          [...n.hijos.map((h) => ({ codigo: h.codigo, nodo: h as Nodo | null })), ...n.hojas.map((c) => ({ codigo: c, nodo: null }))]
            .sort((a, b) => ordenCodigo(a.codigo, b.codigo))
            .map((x) => (x.nodo ? render(x.nodo, prof + 1) : filaCuenta(x.codigo, prof, seccion)))}
      </Fragment>
    );
  };

  const todos = raices.flatMap(function rec(n: Nodo): string[] { return [n.codigo, ...n.hijos.flatMap(rec)]; });
  const s5 = sumar(filtrados.filter((c) => c[0] === "5"));
  const s4 = sumar(filtrados.filter((c) => c[0] === "4"));
  const resultado = Object.fromEntries(Object.keys(s5).map((k) => [k, (s5[k] ?? 0) - (s4[k] ?? 0)]));

  return (
    <div className="rounded-lg border bg-card">
      <div className="flex items-center justify-between border-b px-3 py-1.5 text-xs text-muted-foreground">
        <span>{filtrados.length} cuentas</span>
        <div className="flex gap-1">
          <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => { setCerrados(new Set()); setAbiertosSolo(new Set(todos.filter(esSoloTotal))); }}>
            <ChevronsUpDown className="h-3.5 w-3.5" /> Expandir
          </Button>
          <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => { setCerrados(new Set(todos.filter((c) => c.length > 1))); setAbiertosSolo(new Set()); }}>
            <ChevronsDownUp className="h-3.5 w-3.5" /> Solo grupos
          </Button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-max text-sm">
          <thead>
            <tr className="border-b bg-card text-xs uppercase tracking-wide text-muted-foreground">
              <th className="sticky left-0 z-[2] min-w-[300px] bg-card px-3 py-2 text-left font-semibold">{etiquetaPrimera}</th>
              {columnas.map((c) => (
                <th key={c.id} className={cn("whitespace-nowrap px-3 py-2 text-right font-semibold", c.className)}>{c.titulo}</th>
              ))}
              {accionCuenta && <th className="w-10" />}
            </tr>
          </thead>
          <tbody>
            {raices.map((r) => render(r, 0))}
            {conResultado && filtrados.some((c) => c[0] === "5") && filtrados.some((c) => c[0] === "4") && !busqueda && (
              <tr className="border-t-2 border-primary/40 bg-primary text-primary-foreground font-bold">
                <td className="sticky left-0 z-[1] bg-primary px-3 py-2">Resultado (ingresos − gastos)</td>
                {celdas(resultado, { codigo: null, nivel: "resultado", seccion: "5" })}
                {accionCuenta && <td />}
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
