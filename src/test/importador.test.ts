import { describe, expect, it } from "vitest";
import { clasificarCodigo, detectarColumnas, indiceDigitos, procesarCarga, valoresParaGuardar } from "@/lib/importador";
import type { Agencia } from "@/lib/tipos";

const AGS: Agencia[] = [
  { id: "norte", nombre: "Norte", color: "#000000", orden: 1, activa: true },
  { id: "duran", nombre: "Durán", color: "#000000", orden: 2, activa: true },
  { id: "matriz", nombre: "Matriz", color: "#000000", orden: 3, activa: true },
];
const DIG = indiceDigitos(["4.5.01.05", "4.5.01.10", "5.1.04.05", "4.1.01.15"]);

describe("clasificarCodigo", () => {
  it("reconoce cuentas, subcuentas, grupos y cuentas fuera del presupuesto", () => {
    expect(clasificarCodigo("4.5.01.05", DIG)).toEqual({ tipo: "plan", codigo: "4.5.01.05" });
    expect(clasificarCodigo("450105", DIG)).toEqual({ tipo: "plan", codigo: "4.5.01.05" });
    expect(clasificarCodigo("4501050501", DIG)).toEqual({ tipo: "subcuenta", codigo: "4.5.01.05" });
    expect(clasificarCodigo("4.5.01", DIG).tipo).toBe("grupo");
    expect(clasificarCodigo("4.5", DIG).tipo).toBe("grupo");
    expect(clasificarCodigo("1.1.01.05", DIG).tipo).toBe("fuera");
    expect(clasificarCodigo("4.5.07.90.99", DIG)).toEqual({ tipo: "nueva", codigo: "4.5.07.90.99" });
    expect(clasificarCodigo("4507909", DIG)).toEqual({ tipo: "nueva", codigo: "4.5.07.90.9" });
  });
});

describe("reporte contable", () => {
  const filas = [
    ["COOPERATIVA LOS ANDES LATINOS", "", ""],
    ["Balance de resultados enero 2027", "", ""],
    ["", "", ""],
    ["Código", "Nombre de la cuenta", "Saldo"],
    ["4.5", "GASTOS DE OPERACION", "1.550,00"],
    ["4.5.01", "GASTOS DE PERSONAL", "1.550,00"],
    ["450105", "Sueldo base", "1.000,00"],
    ["45010502", "Horas extra (subcuenta)", "200,00"],
    ["45010503", "Bonos (subcuenta)", "300,00"],
    ["4.5.07.90.99", "Gasto no presupuestado", "50,00"],
    ["5.1.04.05", "Intereses cartera", "-3.000,00"],
    ["1.1.01.05", "Caja", "9.999,00"],
  ];

  it("detecta encabezado, columnas y signo de los ingresos", () => {
    const c = detectarColumnas(filas, DIG, AGS);
    expect(c).toMatchObject({ enc: 3, cCod: 0, cNom: 1, cVal: 2, invertir: true });
  });

  it("no duplica: suma subcuentas sin la cuenta y descarta grupos y balance", () => {
    const c = detectarColumnas(filas, DIG, AGS);
    const r = procesarCarga(filas, c, "duran", DIG);
    const d = r.porAgencia.duran;
    expect(d.valores["4.5.01.05"]).toBe(1000); // la cuenta del plan vino: sus subcuentas se ignoran
    expect(d.valores["5.1.04.05"]).toBe(3000); // signo corregido
    expect(d.extras["4.5.07.90.99"]).toEqual({ nombre: "Gasto no presupuestado", valor: 50 });
    expect(r.n).toMatchObject({ plan: 2, grupo: 4, fuera: 1, nueva: 1 });
    expect(d.gastos).toBe(1050);
    expect(d.ingresos).toBe(3000);
    expect(valoresParaGuardar(d, () => "x")).toHaveLength(3);
  });

  it("sin la cuenta del plan, suma las subcuentas en ella", () => {
    const sinPlan = filas.filter((f) => f[0] !== "450105");
    const c = detectarColumnas(sinPlan, DIG, AGS);
    const r = procesarCarga(sinPlan, c, "duran", DIG);
    expect(r.porAgencia.duran.valores["4.5.01.05"]).toBe(500);
    expect(r.n.sub).toBe(2);
  });

  it("reparte por agencia cuando el reporte trae una columna de agencia", () => {
    const varias = [
      ["Cuenta", "Descripción", "Oficina", "Valor"],
      ["4.5.01.05", "Sueldos", "AG. NORTE", 100],
      ["4.5.01.05", "Sueldos", "AGENCIA DURAN", 80],
      ["4.5.01.05", "Sueldos", "OFICINA MATRIZ", 300],
      ["4.5.01.05", "Sueldos", "CONSOLIDADO", 480],
    ];
    const c = detectarColumnas(varias, DIG, AGS);
    expect(c.cAg).toBe(2);
    expect(c.mapaAg).toMatchObject({ "AG. NORTE": "norte", "AGENCIA DURAN": "duran", "OFICINA MATRIZ": "matriz", CONSOLIDADO: "" });
    const r = procesarCarga(varias, c, "varias", DIG);
    expect(Object.keys(r.porAgencia).sort()).toEqual(["duran", "matriz", "norte"]);
    expect(r.n.sinAgencia).toBe(1);
  });
});
