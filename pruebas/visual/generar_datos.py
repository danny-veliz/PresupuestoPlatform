"""Datos de demostración para la revisión visual. Solo para pruebas locales.

Por defecto, igual que quedará el sistema real antes de enero: presupuesto 2027
del Excel, en elaboración, sin ejecución cargada ni reformas.
Con --simular se agrega ejecución simulada (enero-marzo) y una reforma, para
revisar las pantallas de comparación."""
import json, random, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "herramientas"))
from presupuesto_excel import extraer, extraer_colaboradores, costo_colaborador, AGENCIAS, CONCEPTOS_PERSONAL, PARAMETROS_PERSONAL  # noqa

random.seed(7)
SIMULAR = "--simular" in sys.argv
d = extraer()
ags = [k for k, _, _ in AGENCIAS]
colores = {"norte": "#2478b5", "duran": "#d99413", "matriz": "#206c31"}
codigo_core = {"matriz": 1, "norte": 27885, "duran": 70031}
agencias = [{"id": k, "nombre": n, "color": colores[k], "orden": i + 1, "activa": True, "codigo_core": codigo_core[k]} for i, (k, n, _) in enumerate(AGENCIAS)]
grupos = {"4": "GASTOS", "5": "INGRESOS", **d["grupos"], **d["subgrupos"]}
cuentas = [{"codigo": c, "nombre": n, "es_grupo": True, "activa": True} for c, n in grupos.items()]
cuentas += [{"codigo": c["codigo"], "nombre": c["nombre"], "es_grupo": False, "activa": True} for c in d["cuentas"]]
# Igual que la migración 20261208120000: inversiones mantenidas hasta el vencimiento solo con el total.
cuentas.append({"codigo": "5.1.03.15", "nombre": "MANTENIDAS HASTA EL VENCIMIENTO", "es_grupo": True, "activa": True, "solo_total": True})
pres, ejec, cargas = [], [], []
meses_cargados = {"norte": 3, "duran": 3, "matriz": 2} if SIMULAR else {"norte": 0, "duran": 0, "matriz": 0}
for c in d["cuentas"]:
    for ag in ags:
        v = c["valores"][ag]
        if not any(abs(x) > 0.004 for x in v):
            continue
        pres.append({"anio": 2027, "agencia_id": ag, "cuenta_codigo": c["codigo"], "inicial": v, "vigente": list(v),
                     "total_anio_anterior": c["total2026"][ag], "base_calculo": c["criterio"][ag] or None})
        for m in range(1, meses_cargados[ag] + 1):
            f = random.uniform(0.8, 1.18)
            ejec.append({"anio": 2027, "mes": m, "agencia_id": ag, "cuenta_codigo": c["codigo"], "cuenta_nombre": c["nombre"],
                         "movimiento": round(v[m - 1] * f, 2), "en_catalogo": True})
for ag in ags:
    for m in range(1, meses_cargados[ag] + 1):
        cargas.append({"id": f"{ag}-{m}", "anio": 2027, "mes": m, "agencia_id": ag, "tipo_valor": "movimiento",
                       "archivo_nombre": f"balance_{ag}_{m:02d}.xlsx", "archivo_path": None, "signo_invertido": True,
                       "resumen": {"cuentas_plan": 100, "subcuentas": 4, "no_presupuestadas": 1},
                       "cargado_por_nombre": "Contabilidad", "cargado_at": f"2027-0{m+1}-05T10:00:00Z"})
if SIMULAR:
    ejec.append({"anio": 2027, "mes": 2, "agencia_id": "duran", "cuenta_codigo": "4.5.07.90.99", "cuenta_nombre": "GASTOS VARIOS NO PRESUPUESTADOS",
                 "movimiento": 412.5, "en_catalogo": False})
# Una reforma: +600 a una cuenta de Durán en marzo-agosto
fila = next(p for p in pres if p["agencia_id"] == "duran" and p["cuenta_codigo"].startswith("4.5.03"))
lineas = []
for m in (range(3, 9) if SIMULAR else []):
    antes = fila["vigente"][m - 1]
    fila["vigente"][m - 1] = antes + 100
    lineas.append({"reforma_id": "r1", "agencia_id": "duran", "cuenta_codigo": fila["cuenta_codigo"], "mes": m, "antes": antes, "despues": antes + 100})
reformas = [] if not SIMULAR else [{"id": "r1", "anio": 2027, "numero": 1, "tipo": "ajuste", "estado": "aplicada", "descripcion": "Refuerzo de servicios en Durán",
             "acta_organo": "Asamblea General de Representantes", "acta_numero": "AG-2027-002", "acta_fecha": "2027-02-20",
             "motivo": "Aprobado el refuerzo de servicios por apertura de ventanilla.", "acta_archivo_path": "2027/x.pdf",
             "acta_archivo_nombre": "Acta_AG-2027-002.pdf", "creado_por_nombre": "Gerencia", "creado_at": "2027-02-21T15:00:00Z",
             "anulado_por_nombre": None, "anulado_at": None, "motivo_anulacion": None}]
ejercicios = [{"anio": 2027, "estado": "aprobado" if SIMULAR else "borrador", "descripcion": "Presupuesto 2027", "fuente": d["fuente"], "tolerancia_pct": 5,
               "activos_promedio": 21000000, "patrimonio_promedio": 2600000}]
# Personal (pestaña COLABORADORES), con el mismo cálculo de la base
col = extraer_colaboradores(cuentas=d["cuentas"])
v_col, resumen, por_cuenta = [], {}, {}
for i, c in enumerate(col):
    k = costo_colaborador(c)
    fila = {**c, "id": f"c{i}", "anio": 2027, "activo": True, "mes_ingreso": 1, "mes_salida": None,
            "comisiones_propias": c["comisiones"] is not None, "horas_extras_propias": c["horas_extras"] is not None,
            "sueldo_basico_propio": c["sueldo_basico"] is not None,
            "comisiones": k["comisiones"], "horas_extras": k["horas_extras"],
            "sueldo_basico": c["sueldo_basico"] if c["sueldo_basico"] is not None else PARAMETROS_PERSONAL["sueldo_basico"]}
    v_col.append(fila)
    r = resumen.setdefault(c["agencia_id"], {"agencia_id": c["agencia_id"], "colaboradores": 0, "vacantes": 0, "costo_mensual": 0, "costo_anual": 0})
    r["colaboradores"] += 1; r["vacantes"] += int(c["vacante"]); r["costo_mensual"] += k["total_mensual"]; r["costo_anual"] += k["total_mensual"] * 12
    for concepto, _, cta in CONCEPTOS_PERSONAL:
        for m in range(1, 13):
            key = (c["agencia_id"], cta, m)
            por_cuenta[key] = por_cuenta.get(key, 0) + k[concepto]
personal = {
    "parametros_personal": [{"anio": 2027, **PARAMETROS_PERSONAL}],
    "personal_cuentas": [{"concepto": k, "etiqueta": e, "cuenta_codigo": c, "orden": i + 1} for i, (k, e, c) in enumerate(CONCEPTOS_PERSONAL)],
    "v_colaboradores": v_col,
    "reforma_personal": [],
    "rpc_personal_resumen": list(resumen.values()),
    "rpc_personal_por_cuenta": [{"agencia_id": a, "cuenta_codigo": c, "mes": m, "valor": v} for (a, c, m), v in por_cuenta.items()],
}
out = {**personal, "agencias": agencias, "cuentas": cuentas, "ejercicios": ejercicios, "v_presupuesto": pres, "v_ejecucion": ejec,
       "ejecucion_cargas": cargas, "reformas": reformas, "reforma_lineas": lineas, "presupuesto_ediciones": []}
Path(__file__).with_name("datos.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
print("datos.json:", len(pres), "filas de presupuesto,", len(ejec), "de ejecución")
