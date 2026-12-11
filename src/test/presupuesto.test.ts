import { describe, expect, it } from "vitest";
import { CONSOLIDADO, ModeloPresupuesto, semaforo } from "@/lib/presupuesto";
import type { Agencia, CargaEjecucion, Cuenta, FilaEjecucion, FilaPresupuesto } from "@/lib/tipos";

const AGS: Agencia[] = [
  { id: "norte", nombre: "Norte", color: "#000000", orden: 1, activa: true },
  { id: "duran", nombre: "Durán", color: "#000000", orden: 2, activa: true },
];
const CTAS: Cuenta[] = [
  { codigo: "4.1.01.15", nombre: "Depósitos de ahorro", es_grupo: false, activa: true },
  { codigo: "4.4.02.05", nombre: "Provisión cartera", es_grupo: false, activa: true },
  { codigo: "4.5.01.05", nombre: "Remuneraciones", es_grupo: false, activa: true },
  { codigo: "5.1.04.05", nombre: "Intereses cartera", es_grupo: false, activa: true },
  { codigo: "4.5", nombre: "Gastos de operación", es_grupo: true, activa: true },
];
const mes = (v: number) => Array(12).fill(v);
const fila = (ag: string, c: string, v: number): FilaPresupuesto => ({
  agencia_id: ag, cuenta_codigo: c, inicial: mes(v), vigente: mes(v), total_anio_anterior: 0, base_calculo: null,
});
const PRES = [
  fila("norte", "5.1.04.05", 1000), fila("norte", "4.1.01.15", 200), fila("norte", "4.4.02.05", 50), fila("norte", "4.5.01.05", 400),
  fila("duran", "5.1.04.05", 500), fila("duran", "4.5.01.05", 300),
];
const carga = (ag: string, m: number) => ({ id: `${ag}${m}`, anio: 2027, mes: m, agencia_id: ag }) as CargaEjecucion;
const real = (ag: string, m: number, c: string, v: number): FilaEjecucion => ({
  mes: m, agencia_id: ag, cuenta_codigo: c, cuenta_nombre: null, movimiento: v, en_catalogo: true,
});

describe("ModeloPresupuesto", () => {
  const M = new ModeloPresupuesto(AGS, CTAS, PRES,
    [real("norte", 1, "5.1.04.05", 900), real("norte", 1, "4.5.01.05", 420), real("norte", 1, "4.5.07.90", 15)],
    [carga("norte", 1)],
    { tolerancia_pct: 5, activos_promedio: 120000, patrimonio_promedio: null });

  it("suma por agencia y consolidado", () => {
    expect(M.totales("norte").ingresos).toBe(12000);
    expect(M.totales("norte").gastos).toBe(12 * 650);
    expect(M.totales(CONSOLIDADO).utilidad).toBe(12 * (1500 - 950));
  });

  it("en consolidado compara solo los meses que cada agencia cargó", () => {
    expect(M.mesesCargados(CONSOLIDADO)).toEqual([1]);
    expect(M.presupuestoComparable("5", CONSOLIDADO, [1])).toBe(1000); // Durán no tiene enero cargado
    expect(M.sumaPrefijo("5", CONSOLIDADO, [1])).toBe(1500);
  });

  it("la cascada de indicadores sigue el catálogo SEPS", () => {
    const i = M.indicadores("norte", [1]);
    expect(i.mni).toBe(800);
    expect(i.mnf).toBe(750);
    expect(i.mi).toBe(350);
    expect(i.eficiencia).toBeCloseTo(400 / 750);
    expect(i.roa).toBeCloseTo((350 * 12) / 120000);
    expect(i.roe).toBeNull();
  });

  it("detecta cuentas reales que no están en el presupuesto", () => {
    expect(M.noPresupuestadas("norte", [1])).toEqual([{ codigo: "4.5.07.90", nombre: "Sin nombre", valor: 15 }]);
    expect(M.sumaPrefijo("4", "norte", [1], "real")).toBe(435);
  });

  it("muestra solo las cuentas que la agencia usa", () => {
    expect(M.cuentasDe("duran")).toEqual(["4.5.01.05", "5.1.04.05"]);
    expect(M.cuentasDe("duran", true)).toHaveLength(4);
  });
});

describe("semáforo", () => {
  it("gastos: dentro, en tolerancia, sobregiro", () => {
    expect(semaforo(false, 100, 90, 5).texto).toBe("Dentro");
    expect(semaforo(false, 100, 104, 5).texto).toBe("En tolerancia");
    expect(semaforo(false, 100, 110, 5).nivel).toBe(3);
    expect(semaforo(false, 0, 10, 5).texto).toBe("No presupuestado");
  });
  it("ingresos: cumple, cerca, bajo la meta", () => {
    expect(semaforo(true, 100, 120, 5).texto).toBe("Cumple");
    expect(semaforo(true, 100, 96, 5).texto).toBe("Cerca de la meta");
    expect(semaforo(true, 100, 80, 5).nivel).toBe(3);
  });
});
