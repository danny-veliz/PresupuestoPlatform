import { describe, expect, it } from "vitest";
import { lineasDeCambio, nombreSeguro, repartir } from "@/lib/reforma";

describe("repartir", () => {
  it("reparte proporcional al presupuesto y la suma es exacta", () => {
    const base = [100, 100, 200, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const r = repartir(100, base, 1, "proporcional");
    expect(r.slice(0, 3)).toEqual([25, 25, 50]);
    expect(r.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 10);
  });
  it("en partes iguales desde un mes, con el redondeo en el último", () => {
    const r = repartir(100, Array(12).fill(0), 10, "igual");
    expect(r.slice(9)).toEqual([33.33, 33.33, 33.34]);
    expect(r.slice(0, 9).every((v) => v === 0)).toBe(true);
  });
  it("sin presupuesto base cae a partes iguales", () => {
    expect(repartir(-60, Array(12).fill(0), 7, "proporcional").slice(6)).toEqual([-10, -10, -10, -10, -10, -10]);
  });
});

describe("lineasDeCambio", () => {
  it("devuelve solo los meses que cambian", () => {
    const a = Array(12).fill(10);
    const n = [...a];
    n[2] = 15;
    n[5] = 10.001;
    expect(lineasDeCambio("norte", "4.5.01.05", a, n)).toEqual([{ agencia: "norte", codigo: "4.5.01.05", mes: 3, valor: 15 }]);
  });
});

it("nombreSeguro limpia acentos y espacios", () => {
  expect(nombreSeguro("Acta Asamblea N° 3 – reforma.pdf")).toBe("Acta_Asamblea_N_3_reforma.pdf");
});
