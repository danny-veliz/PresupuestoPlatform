// Prueba con el archivo real que bajan los jefes de agencia del core
// (Presupuesto/Plan de cuentas Septiembre 2026.xlsx). Si el archivo no está, se omite.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { detectarColumnas, indiceDigitos, periodoArchivo, procesarCarga, type Filas } from "@/lib/importador";
import type { Agencia } from "@/lib/tipos";

const RUTA = resolve(__dirname, "../../Presupuesto/Plan de cuentas Septiembre 2026.xlsx");
const AGENCIAS: Agencia[] = [
  { id: "norte", nombre: "Norte", color: "", orden: 1, activa: true },
  { id: "duran", nombre: "Durán", color: "", orden: 2, activa: true },
  { id: "matriz", nombre: "Matriz", color: "", orden: 3, activa: true },
];

describe.skipIf(!existsSync(RUTA))("reporte del core (Plan de cuentas)", () => {
  const libro = XLSX.read(readFileSync(RUTA));
  const filas = XLSX.utils.sheet_to_json<unknown[]>(libro.Sheets[libro.SheetNames[0]], { header: 1, defval: "" }) as Filas;
  // Cuentas del presupuesto (como en el catálogo): las de 4 y 5 que trae el archivo, menos su cuenta de cierre.
  const codigos = [...new Set(filas.slice(1).map((r) => String(r[4])).filter((c) => /^[45]\./.test(c) && c !== "5.9.01.05"))];
  const digitos = indiceDigitos(codigos);
  const col = detectarColumnas(filas, digitos, AGENCIAS);

  it("reconoce débito − crédito, saldo inicial, agencia y período", () => {
    expect(col.modo).toBe("debcred");
    expect(String(filas[0][col.cDeb])).toMatch(/D.bito/);
    expect(String(filas[0][col.cCred])).toMatch(/credito/);
    expect(col.cIni).toBe(7);
    expect(col.invertir).toBe(true);
    expect(col.mapaAg).toEqual({ Norte: "norte", Duran: "duran", Matriz: "matriz" });
    expect(periodoArchivo(filas, col)).toEqual({ mes: 9, anio: 2026 });
  });

  it("toma el movimiento del mes y no la columna PRESUPUESTO llenada a mano", () => {
    const r = procesarCarga(filas, col, "varias", digitos);
    expect(Object.keys(r.porAgencia).sort()).toEqual(["duran", "matriz", "norte"]);
    expect(r.porAgencia.norte.valores["4.5.01.05.05"]).toBeCloseTo(6314.96, 2); // 6.809,96 − 495
    expect(r.porAgencia.norte.valores["5.1.04.20.05"]).toBeCloseTo(50061.72, 2); // ingreso: crédito − débito
    expect(r.porAgencia.norte.iniciales["4.5.01.05.05"]).toBeCloseTo(53234.94, 2); // acumulado enero–agosto
    expect(r.n.fuera).toBeGreaterThan(1000); // activos, pasivos, patrimonio y orden se ignoran
  });

  it("si se elige una sola agencia, toma solo sus filas", () => {
    const r = procesarCarga(filas, col, "duran", digitos);
    expect(Object.keys(r.porAgencia)).toEqual(["duran"]);
    expect(r.porAgencia.duran.valores["4.5.01.05.05"]).toBeCloseTo(5929.75, 2);
    expect(r.n.otrasAgencias).toBeGreaterThan(0);
  });
});
