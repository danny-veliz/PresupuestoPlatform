import { describe, expect, it } from "vitest";
import { aplicarCambios, calcular, diferencias, mensualPorCuenta, periodoColaborador, type Colaborador, type ConceptoPersonal, type ParametrosPersonal } from "@/lib/personal";
import { MESES } from "@/lib/formato";

const P: ParametrosPersonal = {
  anio: 2027, sueldo_basico: 500, pct_comision: 0.2, pct_horas_extras: 0.3,
  pct_aporte_patronal: 0.1215, pct_fondo_reserva: 0.0833, pct_secap: 0.01, divisor_vacaciones: 24,
};
const CONCEPTOS: ConceptoPersonal[] = [
  { concepto: "sueldo", etiqueta: "Sueldo", cuenta_codigo: "4.5.01.05.05", orden: 1 },
  { concepto: "decimo_cuarto", etiqueta: "Décimo cuarto", cuenta_codigo: "4.5.01.10.10", orden: 2 },
];
const base = (x: Partial<Colaborador>): Colaborador => ({
  id: "a", anio: 2027, agencia_id: "duran", nombre: "X", cargo: "Y", vacante: false, activo: true, orden: 1,
  mes_ingreso: 1, mes_salida: null, sueldo_base: 600, comisiones: null, horas_extras: null, sueldo_basico: null, ...x,
});

describe("costo de un colaborador (fórmulas de la hoja PERSONAL)", () => {
  it("gerente general de la pestaña COLABORADORES", () => {
    const k = calcular(base({ sueldo_base: 5500, sueldo_basico: 501 }), P);
    expect(k.comisiones).toBeCloseTo(1100, 9);
    expect(k.horas_extras).toBeCloseTo(330, 9);
    expect(k.base_imponible).toBeCloseTo(6930, 9);
    expect(k.aporte_patronal).toBeCloseTo(841.995, 9);
    expect(k.total_mensual).toBeCloseTo(9326.564, 6);
    expect(k.total_anual).toBeCloseTo(111918.768, 6);
  });
  it("jefe de Norte con comisión y horas extras propias", () => {
    const k = calcular(base({ sueldo_base: 1500, comisiones: 200, horas_extras: 30, sueldo_basico: 490 }), P);
    expect(k.total_mensual).toBeCloseTo(2358.687333333334, 6);
  });
  it("solo cuesta los meses en que trabaja", () => {
    expect(calcular(base({ mes_ingreso: 7 }), P).meses).toBe(6);
    expect(calcular(base({ mes_salida: 9 }), P).meses).toBe(9);
    expect(calcular(base({ activo: false }), P).total_anual).toBe(0);
  });
});

describe("cambios de personal", () => {
  const lista = [base({ id: "salao" })];
  it("nuevo desde julio y baja desde octubre → diferencias por cuenta y mes", () => {
    const antes = mensualPorCuenta(lista, P, CONCEPTOS);
    const r = aplicarCambios(lista, P, [
      { accion: "nuevo", datos: { agencia_id: "duran", cargo: "ASESOR", sueldo_base: 600, mes_ingreso: 7 } },
      { accion: "baja", id: "salao", desde_mes: 10 },
    ]);
    expect(r.colaboradores[1].vacante).toBe(true);
    const d = diferencias(antes, mensualPorCuenta(r.colaboradores, r.parametros, CONCEPTOS));
    const sueldo = d.find((x) => x.codigo === "4.5.01.05.05")!;
    expect(sueldo.meses.slice(0, 6)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(sueldo.meses[6]).toBe(600);
    expect(sueldo.meses[9]).toBe(0); // entra uno, sale otro
    expect(sueldo.total).toBe(600 * 3);
  });
  it("un cambio de parámetro afecta solo a quienes usan el valor del año", () => {
    const l = [base({ id: "a" }), base({ id: "b", sueldo_basico: 490 })];
    const r = aplicarCambios(l, P, [{ accion: "parametros", datos: { sueldo_basico: 512 } }]);
    const d = diferencias(mensualPorCuenta(l, P, CONCEPTOS), mensualPorCuenta(r.colaboradores, r.parametros, CONCEPTOS));
    expect(d).toHaveLength(1);
    expect(d[0].total).toBeCloseTo(12, 9);
  });
  it("describe el período", () => {
    expect(periodoColaborador({ mes_ingreso: 1, mes_salida: null, activo: true }, MESES)).toBe("Todo el año");
    expect(periodoColaborador({ mes_ingreso: 7, mes_salida: null, activo: true }, MESES)).toBe("Desde julio");
    expect(periodoColaborador({ mes_ingreso: 3, mes_salida: 9, activo: true }, MESES)).toBe("Marzo a septiembre");
  });
});
