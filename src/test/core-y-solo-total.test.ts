import { describe, expect, it } from "vitest";
import { detectarColumnas, indiceDigitos, periodoArchivo, procesarCarga, type Filas } from "@/lib/importador";
import { ModeloPresupuesto } from "@/lib/presupuesto";
import type { Agencia, Cuenta, FilaPresupuesto } from "@/lib/tipos";

const AGS: Agencia[] = [
  { id: "norte", nombre: "Norte", color: "#000000", orden: 1, activa: true, codigo_core: 27885 },
  { id: "duran", nombre: "Durán", color: "#000000", orden: 2, activa: true, codigo_core: 70031 },
];
const CTAS: Cuenta[] = [
  { codigo: "5.1", nombre: "INTERESES", es_grupo: true, activa: true },
  { codigo: "5.1.03.15", nombre: "MANTENIDAS HASTA EL VENCIMIENTO", es_grupo: true, activa: true, solo_total: true },
  { codigo: "5.1.03.15.10", nombre: "INTERES INVERSION COAC METROPOLIS", es_grupo: false, activa: true },
  { codigo: "5.1.03.15.20", nombre: "INTERES DE INVERSION COAC SAN FRANCISCO ASIS", es_grupo: false, activa: true },
  { codigo: "5.1.04.05", nombre: "INTERESES CARTERA", es_grupo: false, activa: true },
  { codigo: "4.5.01.05", nombre: "REMUNERACIONES", es_grupo: false, activa: true },
];
const fila = (ag: string, c: string, v: number): FilaPresupuesto => ({
  agencia_id: ag, cuenta_codigo: c, inicial: Array(12).fill(v), vigente: Array(12).fill(v), total_anio_anterior: 0, base_calculo: null,
});
const M = new ModeloPresupuesto(AGS, CTAS, [
  fila("norte", "5.1.03.15.10", 10), fila("norte", "5.1.03.15.20", 5), fila("norte", "5.1.04.05", 100), fila("norte", "4.5.01.05", 40),
]);

describe("Cuentas solo total", () => {
  it("encuentra el grupo marcado de una cuenta", () => {
    expect(M.soloTotalDe("5.1.03.15.20")).toBe("5.1.03.15");
    expect(M.soloTotalDe("5.1.04.05")).toBeNull();
  });

  it("junta las cuentas del grupo en una línea, en su lugar", () => {
    const r = M.resumir(["4.5.01.05", "5.1.03.15.10", "5.1.03.15.20", "5.1.04.05"]);
    expect(r).toEqual([
      { codigo: "4.5.01.05", hojas: ["4.5.01.05"] },
      { codigo: "5.1.03.15", hojas: ["5.1.03.15.10", "5.1.03.15.20"] },
      { codigo: "5.1.04.05", hojas: ["5.1.04.05"] },
    ]);
    const total = r[1].hojas.reduce((s, h) => s + M.valor(h, "norte"), 0);
    expect(total).toBe(12 * 15);
    expect(M.nombreCuenta("5.1.03.15")).toBe("MANTENIDAS HASTA EL VENCIMIENTO");
  });

  it("el grupo no es cuenta de movimiento", () => {
    expect(M.hojas).not.toContain("5.1.03.15");
  });
});

describe("Saldos traídos del sistema contable (función core-saldos)", () => {
  // Mismo formato que devuelve supabase/functions/core-saldos/index.ts.
  const filas: Filas = [
    ["mes", "anio", "Fecha", "Agencia", "Código", "Cod", "Nombre", "Saldo Inicial", "Total Débito", "total_credito", "saldo_final"],
    ["09", 2026, "2026-09-30", "Norte", "4.5.01.05", "45010505", "SUELDOS", 4000, 500, 0, 4500],
    ["09", 2026, "2026-09-30", "Norte", "5.1.03.15.10", "51031510", "INTERES INVERSION COAC METROPOLIS", -800, 0, 120, -920],
    ["09", 2026, "2026-09-30", "Norte", "5.1.03.15.65", "51031565", "INTERES INVERSION COAC NUEVA", 0, 0, 30, -30],
    ["09", 2026, "2026-09-30", "Durán", "5.1.04.05", "51040505", "CARTERA", -9000, 0, 1000, -10000],
  ];
  const dig = indiceDigitos(M.hojas);
  const col = detectarColumnas(filas, dig, AGS);

  it("reconoce columnas, agencias, período y signo", () => {
    expect(col.modo).toBe("debcred");
    expect(col.cIni).toBe(7);
    expect(col.mapaAg).toEqual({ Norte: "norte", "Durán": "duran" });
    expect(col.invertir).toBe(true);
    expect(periodoArchivo(filas, col)).toEqual({ mes: 9, anio: 2026 });
  });

  it("calcula el valor del mes como débito − crédito", () => {
    const r = procesarCarga(filas, col, "varias", dig);
    expect(r.porAgencia.norte.valores["4.5.01.05"]).toBe(500); // subcuenta 45010505 sumada a su cuenta
    expect(r.porAgencia.norte.valores["5.1.03.15.10"]).toBe(120);
    expect(r.porAgencia.duran.valores["5.1.04.05"]).toBe(1000);
    // Una cooperativa nueva queda como no presupuestada, sin perderse.
    expect(r.porAgencia.norte.extras["5.1.03.15.65"]).toEqual({ nombre: "INTERES INVERSION COAC NUEVA", valor: 30 });
  });
});
