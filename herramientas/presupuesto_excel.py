"""
Lee el presupuesto aprobado desde el Excel consolidado y lo valida al centavo.
Lo usa generar_migracion_presupuesto.py.

Fuente:  Presupuesto/PRESUPUESTO_GENERAL_2027_CONSOLIDADO 2.xlsx
  - PLAN DE CUENTAS UNICO : valores mensuales 2027 por cuenta y agencia
  - PRESUPUESTO UNIFICADO : nombres de grupos, total 2026 consolidado
  - PRESUPUESTO NORTE / DURAN / MATRIZ : total 2026 y criterio por agencia
  - COLABORADORES : personal de las 3 agencias (extraer_colaboradores)
  - RESUMEN GENERAL / RESUMEN PERSONAL : totales de control

La función extraer() valida que la suma por cuenta cuadre con los totales del Excel
y se detiene si hay diferencias mayores a 1 centavo.
"""
import json
import re
import sys
from datetime import datetime
from pathlib import Path

import openpyxl

PROYECTO = Path(__file__).resolve().parent.parent
EXCEL_POR_DEFECTO = PROYECTO / "Presupuesto" / "PRESUPUESTO_GENERAL_2027_CONSOLIDADO 2.xlsx"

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


def extraer(EXCEL=EXCEL_POR_DEFECTO, anio=2027):
    EXCEL = Path(EXCEL)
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
        "anio": anio,
        "generado": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "fuente": EXCEL.name,
        "agencias": [{"id": k, "nombre": n} for k, n, _ in AGENCIAS],
        "grupos": grupos,
        "subgrupos": subgrupos,
        "personal": personal,
        "cuentas": cuentas,
    }
    return datos


# ---------------------------------------------------------------------------
# Personal (pestaña COLABORADORES)
# ---------------------------------------------------------------------------
# Fórmulas de la hoja PERSONAL de cada agencia (la pestaña consolidada solo
# tiene los valores pegados). Si un colaborador no sigue la fórmula de
# comisiones u horas extras, o tiene otro sueldo básico, se guarda su valor
# propio: así el costo queda exactamente como en el Excel.
PARAMETROS_PERSONAL = {
    "sueldo_basico": 500.0,
    "pct_comision": 0.20,
    "pct_horas_extras": 0.30,
    "pct_aporte_patronal": 0.1215,
    "pct_fondo_reserva": 0.0833,
    "pct_secap": 0.01,
    "divisor_vacaciones": 24.0,
}

# Concepto de la nómina -> cuenta contable que lo recibe.
CONCEPTOS_PERSONAL = [
    ("sueldo", "Sueldo base", "4.5.01.05.05"),
    ("comisiones", "Comisiones", "4.5.01.90.05"),
    ("horas_extras", "Horas extras", "4.5.01.90.15"),
    ("aporte_patronal", "Aporte patronal", "4.5.01.20.05"),
    ("fondo_reserva", "Fondo de reserva", "4.5.01.35"),
    ("decimo_tercero", "Décimo tercero", "4.5.01.10.05"),
    ("decimo_cuarto", "Décimo cuarto", "4.5.01.10.10"),
    ("vacaciones", "Vacaciones", "4.5.01.90.20"),
    ("secap", "SECAP-IECE", "4.5.01.20.15"),
]


def costo_colaborador(c, p=PARAMETROS_PERSONAL):
    """Mismo cálculo que la vista v_colaboradores (mensual, por concepto)."""
    com = c["comisiones"] if c["comisiones"] is not None else c["sueldo_base"] * p["pct_comision"]
    he = c["horas_extras"] if c["horas_extras"] is not None else com * p["pct_horas_extras"]
    base = c["sueldo_base"] + com + he
    sbu = c["sueldo_basico"] if c["sueldo_basico"] is not None else p["sueldo_basico"]
    k = {"sueldo": c["sueldo_base"], "comisiones": com, "horas_extras": he,
         "aporte_patronal": base * p["pct_aporte_patronal"], "fondo_reserva": base * p["pct_fondo_reserva"],
         "decimo_tercero": base / 12, "decimo_cuarto": sbu / 12,
         "vacaciones": base / p["divisor_vacaciones"], "secap": base * p["pct_secap"]}
    k["total_mensual"] = sum(k[x] for x in ("sueldo", "comisiones", "horas_extras", "aporte_patronal",
                                            "fondo_reserva", "decimo_tercero", "decimo_cuarto",
                                            "vacaciones", "secap"))
    return k


def extraer_colaboradores(EXCEL=EXCEL_POR_DEFECTO, cuentas=None):
    """Lee COLABORADORES, lo valida contra RESUMEN PERSONAL y devuelve la lista."""
    wb = openpyxl.load_workbook(EXCEL, data_only=True)
    ws = wb["COLABORADORES"]
    enc = [str(v or "").strip().upper() for v in next(ws.iter_rows(min_row=3, max_row=3, values_only=True))]
    esperado = ["AGENCIA", "NOMBRE DEL COLABORADOR", "CARGO", "SUELDO BASE", "COMISIONES", "HORAS EXTRAS"]
    if enc[:6] != esperado:
        sys.exit(f"COLABORADORES: encabezados inesperados {enc[:6]}")
    p = PARAMETROS_PERSONAL
    claves = {k.upper(): k for k, _, _ in AGENCIAS}
    lista, errores = [], []
    for i, f in enumerate(ws.iter_rows(min_row=4, values_only=True), start=1):
        if not f[0]:
            continue
        ag = claves.get(str(f[0]).strip().upper())
        if not ag:
            errores.append(f"Fila {i + 3}: agencia desconocida {f[0]!r}")
            continue
        nombre, cargo = str(f[1] or "").strip(), str(f[2] or "").strip()
        sueldo, com, he, sbu = num(f[3]), num(f[4]), num(f[5]), num(f[10])
        c = {"agencia_id": ag, "nombre": nombre, "cargo": cargo,
             "vacante": nombre.upper().startswith(("POR CONTRATAR", "POR DEFINIR", "NUEVO")),
             "sueldo_base": sueldo,
             "comisiones": None if abs(com - sueldo * p["pct_comision"]) < 1e-6 else com,
             "horas_extras": None if abs(he - com * p["pct_horas_extras"]) < 1e-6 else he,
             "sueldo_basico": None if abs(sbu - p["sueldo_basico"]) < 1e-6 else sbu,
             "orden": i}
        k = costo_colaborador(c)
        if abs(k["total_mensual"] - num(f[14])) > 1e-6:
            errores.append(f"{nombre}: total mensual calculado {k['total_mensual']:.6f} vs Excel {num(f[14]):.6f}")
        lista.append(c)

    # Control contra RESUMEN PERSONAL (número de personas y costo anual por agencia)
    rp = {}
    for fila in wb["RESUMEN PERSONAL"].iter_rows(min_row=4, values_only=True):
        if isinstance(fila[0], str) and fila[0].strip().upper() in claves:
            rp[claves[fila[0].strip().upper()]] = (int(num(fila[1])), num(fila[3]))
    for ag, (n_esp, costo_esp) in rp.items():
        n = sum(1 for c in lista if c["agencia_id"] == ag)
        costo = sum(costo_colaborador(c)["total_mensual"] * 12 for c in lista if c["agencia_id"] == ag)
        print(f"  Personal {ag:7s} {n:3d} colaboradores  costo anual {costo:>14,.2f}")
        if n != n_esp or abs(costo - costo_esp) > 0.01:
            errores.append(f"Personal {ag}: {n} / {costo:,.2f} vs RESUMEN PERSONAL {n_esp} / {costo_esp:,.2f}")
    if errores:
        sys.exit("ERRORES EN COLABORADORES:\n  " + "\n  ".join(errores))

    # Informativo: cuánto se aparta la nómina de lo presupuestado en cada cuenta.
    if cuentas:
        por_codigo = {c["codigo"]: c for c in cuentas}
        for ag, _, _ in AGENCIAS:
            for concepto, etiqueta, codigo in CONCEPTOS_PERSONAL:
                calc = sum(costo_colaborador(c)[concepto] * 12 for c in lista if c["agencia_id"] == ag)
                pres = sum(por_codigo[codigo]["valores"][ag]) if codigo in por_codigo else 0.0
                if abs(calc - pres) >= 0.005:
                    print(f"    aviso {ag}: {etiqueta} nómina {calc:,.2f} vs presupuesto {pres:,.2f} ({codigo})")
    return lista
