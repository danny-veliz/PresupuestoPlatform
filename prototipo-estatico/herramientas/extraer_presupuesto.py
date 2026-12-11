"""
Extrae el presupuesto aprobado 2027 desde el Excel consolidado y genera
app/js/datos-presupuesto.js (datos base del sistema).

Fuente:  Presupuesto/PRESUPUESTO_GENERAL_2027_CONSOLIDADO 2.xlsx
  - PLAN DE CUENTAS UNICO : valores mensuales 2027 por cuenta y agencia
  - PRESUPUESTO UNIFICADO : nombres de grupos, total 2026 consolidado
  - PRESUPUESTO NORTE / DURAN / MATRIZ : total 2026 y criterio por agencia
  - RESUMEN GENERAL / RESUMEN PERSONAL : totales de control

Uso:  python herramientas/extraer_presupuesto.py [ruta_excel]
El script valida que la suma por cuenta cuadre con los totales del Excel
y se detiene si hay diferencias mayores a 1 centavo.
"""
import json
import re
import sys
from datetime import datetime
from pathlib import Path

import openpyxl

RAIZ = Path(__file__).resolve().parent.parent  # prototipo-estatico/
PROYECTO = RAIZ.parent
EXCEL = Path(sys.argv[1]) if len(sys.argv) > 1 else PROYECTO / "Presupuesto" / "PRESUPUESTO_GENERAL_2027_CONSOLIDADO 2.xlsx"
SALIDA = RAIZ / "app" / "js" / "datos-presupuesto.js"

AGENCIAS = [("norte", "Norte", "PRESUPUESTO NORTE"),
            ("duran", "Durán", "PRESUPUESTO DURAN"),
            ("matriz", "Matriz", "PRESUPUESTO MATRIZ")]


def num(v):
    if v is None or v == "" or v == "-":
        return 0.0
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def r6(v):
    return round(float(v), 6)


def codigo_valido(c):
    return isinstance(c, str) and re.fullmatch(r"[45](\.\d+)*", c.strip() or "") is not None


def main():
    wb = openpyxl.load_workbook(EXCEL, data_only=True)

    # ---------- Plan de cuentas único (fuente de valores mensuales) ----------
    ws = wb["PLAN DE CUENTAS UNICO"]
    cuentas = []
    subgrupos = {}
    for fila in ws.iter_rows(min_row=4, values_only=True):
        cod = fila[0]
        if not codigo_valido(cod):
            continue
        cod = cod.strip()
        if cod.count(".") < 3:  # filas de subtotal (p. ej. 4.5.01 GASTOS DE PERSONAL)
            subgrupos[cod] = str(fila[1]).strip()
            continue
        meses = {
            "norte": [r6(num(x)) for x in fila[2:14]],
            "duran": [r6(num(x)) for x in fila[14:26]],
            "matriz": [r6(num(x)) for x in fila[26:38]],
        }
        cuentas.append({"codigo": cod, "nombre": str(fila[1]).strip(), "valores": meses})

    # ---------- Unificado: nombres de grupos y total 2026 consolidado ----------
    ws = wb["PRESUPUESTO UNIFICADO"]
    grupos = {}
    total_2026_cons = {}
    control_unif = {}
    for fila in ws.iter_rows(min_row=5, values_only=True):
        cod, nombre = fila[0], fila[1]
        if codigo_valido(cod):
            cod = cod.strip()
            if cod.count(".") == 1:  # 4.1, 4.5, 5.1 ...
                grupos[cod] = str(nombre).strip()
            total_2026_cons[cod] = num(fila[18])
        elif isinstance(nombre, str) and nombre.strip() in ("TOTAL GASTOS", "TOTAL INGRESOS"):
            control_unif[nombre.strip()] = num(fila[14])

    # ---------- Hojas por agencia: total 2026 y criterio ----------
    por_agencia_2026 = {}
    criterios = {}
    for clave, _, hoja in AGENCIAS:
        ws = wb[hoja]
        encab = [str(c).strip().upper() if c is not None else "" for c in next(ws.iter_rows(min_row=4, max_row=4, values_only=True))]

        def col(*opciones):
            for o in opciones:
                for i, h in enumerate(encab):
                    if h.startswith(o):
                        return i
            return None
        c_2026 = col("TOTAL 2026")
        c_crit = col("BASE DE CÁLCULO", "BASE DE CALCULO", "CRITERIO")
        por_agencia_2026[clave] = {}
        criterios[clave] = {}
        for fila in ws.iter_rows(min_row=5, values_only=True):
            cod = fila[0]
            if not codigo_valido(cod):
                continue
            cod = cod.strip()
            if cod.count(".") == 2:
                subgrupos.setdefault(cod, str(fila[1]).strip())
            por_agencia_2026[clave][cod] = num(fila[c_2026]) if c_2026 is not None else 0.0
            if c_crit is not None and fila[c_crit]:
                criterios[clave][cod] = str(fila[c_crit]).strip()

    for c in cuentas:
        c["total2026"] = {k: r6(por_agencia_2026[k].get(c["codigo"], 0.0)) for k, _, _ in AGENCIAS}
        c["criterio"] = {k: criterios[k].get(c["codigo"], "") for k, _, _ in AGENCIAS}
        c["total2026Consolidado"] = r6(total_2026_cons.get(c["codigo"], sum(c["total2026"].values())))

    # ---------- Totales de control ----------
    ws = wb["RESUMEN GENERAL"]
    resumen = {}
    for fila in ws.iter_rows(min_row=4, values_only=True):
        if isinstance(fila[0], str) and fila[0].strip().upper() in ("NORTE", "DURAN", "MATRIZ", "TOTAL CONSOLIDADO"):
            resumen[fila[0].strip().upper()] = {"ingresos": num(fila[1]), "egresos": num(fila[2]),
                                                 "utilidad": num(fila[3]), "gastoPersonal": num(fila[4]),
                                                 "colaboradores": int(num(fila[6])), "costoPersonal": num(fila[7])}

    # ---------- Validaciones al centavo ----------
    errores = []
    for clave, nombre, _ in AGENCIAS:
        ing = sum(sum(c["valores"][clave]) for c in cuentas if c["codigo"].startswith("5"))
        egr = sum(sum(c["valores"][clave]) for c in cuentas if c["codigo"].startswith("4"))
        ref = resumen[clave.upper()]
        for etiqueta, a, b in (("ingresos", ing, ref["ingresos"]), ("egresos", egr, ref["egresos"])):
            if abs(a - b) > 0.01:
                errores.append(f"{nombre} {etiqueta}: calculado {a:,.2f} vs Excel {b:,.2f}")
        print(f"  {nombre:8s} ingresos {ing:>14,.2f}  egresos {egr:>14,.2f}  utilidad {ing-egr:>12,.2f}")
    tot_ing = sum(sum(sum(v) for v in c["valores"].values()) for c in cuentas if c["codigo"].startswith("5"))
    tot_egr = sum(sum(sum(v) for v in c["valores"].values()) for c in cuentas if c["codigo"].startswith("4"))
    print(f"  {'TOTAL':8s} ingresos {tot_ing:>14,.2f}  egresos {tot_egr:>14,.2f}  utilidad {tot_ing-tot_egr:>12,.2f}")
    if abs(tot_ing - control_unif.get("TOTAL INGRESOS", tot_ing)) > 0.01:
        errores.append("Total ingresos no cuadra con PRESUPUESTO UNIFICADO")
    if abs(tot_egr - control_unif.get("TOTAL GASTOS", tot_egr)) > 0.01:
        errores.append("Total gastos no cuadra con PRESUPUESTO UNIFICADO")
    if errores:
        print("ERRORES DE CUADRE:\n  " + "\n  ".join(errores))
        sys.exit(1)

    personal = {k: {"colaboradores": resumen[k.upper()]["colaboradores"],
                    "costoAnual": r6(resumen[k.upper()]["costoPersonal"])} for k, _, _ in AGENCIAS}

    datos = {
        "anio": 2027,
        "generado": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "fuente": EXCEL.name,
        "agencias": [{"id": k, "nombre": n} for k, n, _ in AGENCIAS],
        "grupos": grupos,
        "subgrupos": subgrupos,
        "personal": personal,
        "cuentas": cuentas,
    }
    SALIDA.write_text(
        "/* Generado automáticamente por herramientas/extraer_presupuesto.py — no editar a mano. */\n"
        "window.PRESUPUESTO_BASE = " + json.dumps(datos, ensure_ascii=False, separators=(",", ":")) + ";\n",
        encoding="utf-8")
    print(f"OK: {len(cuentas)} cuentas -> {SALIDA}")


if __name__ == "__main__":
    main()
