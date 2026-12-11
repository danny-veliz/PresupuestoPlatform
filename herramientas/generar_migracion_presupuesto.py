"""
Genera la migración SQL con el presupuesto aprobado, leído del Excel oficial.

Uso:
  python herramientas/generar_migracion_presupuesto.py [ruta_excel] [anio]

Escribe supabase/migrations/<version>_presupuesto_<anio>.sql con:
  * catálogo de agencias y cuentas (grupos, subgrupos y cuentas de movimiento),
  * ejercicio <anio> en borrador,
  * presupuesto inicial mes a mes (sin redondear: 6 decimales, como el Excel),
  * referencia del año anterior y criterio de cálculo por agencia,
  * parámetros de personal y colaboradores (pestaña COLABORADORES),
  * y al final aprobar_ejercicio(<anio>), que copia el inicial al vigente.

Antes de escribir valida al centavo contra los totales del Excel (ver
presupuesto_excel.py). Al final la migración vuelve a verificar los totales
dentro de Postgres y aborta si no cuadran.

Para un año nuevo: se corre con el Excel de ese año y se obtiene una migración
nueva. El catálogo se agrega con ON CONFLICT: no pisa cuentas existentes.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from presupuesto_excel import (AGENCIAS, CONCEPTOS_PERSONAL, EXCEL_POR_DEFECTO, PARAMETROS_PERSONAL,  # noqa: E402
                               costo_colaborador, extraer, extraer_colaboradores)

PROYECTO = Path(__file__).resolve().parent.parent
COLORES = {"norte": "#2478b5", "duran": "#d99413", "matriz": "#206c31"}
VERSIONES = {2027: "20261207120300"}


def q(texto):
    return "'" + str(texto).replace("'", "''") + "'"


def n(valor):
    # Hasta 6 decimales, sin notación científica ni ceros sobrantes.
    s = f"{float(valor):.6f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def en_uso(c, ag):
    return any(abs(v) > 0.004 for v in c["valores"][ag])


def bloques(filas, encabezado, tam=400):
    out = []
    for i in range(0, len(filas), tam):
        out.append(encabezado + "\n" + ",\n".join(filas[i:i + tam]))
    return out


def main():
    excel = Path(sys.argv[1]) if len(sys.argv) > 1 else EXCEL_POR_DEFECTO
    anio = int(sys.argv[2]) if len(sys.argv) > 2 else 2027
    datos = extraer(excel, anio)
    colaboradores = extraer_colaboradores(excel, datos["cuentas"])
    cuentas = datos["cuentas"]
    ags = [k for k, _, _ in AGENCIAS]

    sql = [
        f"-- Presupuesto aprobado {anio}. GENERADO por herramientas/generar_migracion_presupuesto.py",
        f"-- Fuente: {datos['fuente']} — no editar a mano: corregir el Excel y regenerar.",
        "",
        "-- Agencias",
        "INSERT INTO public.agencias (id, nombre, color, orden) VALUES",
        ",\n".join(f"  ({q(k)}, {q(nom)}, {q(COLORES.get(k, '#206c31'))}, {i + 1})"
                   for i, (k, nom, _) in enumerate(AGENCIAS)),
        "ON CONFLICT (id) DO NOTHING;",
        "",
        "-- Catálogo: secciones, grupos y subgrupos (solo nombran totales)",
    ]
    grupos = {"4": "GASTOS", "5": "INGRESOS", **datos["grupos"], **datos["subgrupos"]}
    sql.append("INSERT INTO public.cuentas (codigo, nombre, es_grupo) VALUES")
    sql.append(",\n".join(f"  ({q(c)}, {q(nom)}, true)" for c, nom in sorted(grupos.items())))
    sql.append("ON CONFLICT (codigo) DO NOTHING;")
    sql.append("")
    sql.append("-- Catálogo: cuentas de movimiento")
    sql.append("INSERT INTO public.cuentas (codigo, nombre) VALUES")
    sql.append(",\n".join(f"  ({q(c['codigo'])}, {q(c['nombre'])})" for c in cuentas))
    sql.append("ON CONFLICT (codigo) DO NOTHING;")
    sql.append("")
    sql.append(f"INSERT INTO public.ejercicios (anio, estado, descripcion, fuente) VALUES "
               f"({anio}, 'borrador', {q(f'Presupuesto {anio} aprobado por la Asamblea')}, {q(datos['fuente'])});")
    sql.append("")

    filas_ini, filas_ref = [], []
    for c in cuentas:
        for ag in ags:
            if en_uso(c, ag):
                for m, v in enumerate(c["valores"][ag], start=1):
                    filas_ini.append(f"  ({anio},{q(ag)},{q(c['codigo'])},{m},{n(v)})")
            t26 = c["total2026"][ag]
            crit = c["criterio"][ag]
            if en_uso(c, ag) or abs(t26) > 0.004 or crit:
                filas_ref.append(f"  ({anio},{q(ag)},{q(c['codigo'])},{n(t26)},{q(crit) if crit else 'NULL'})")

    sql.append("-- Presupuesto inicial (una fila por agencia, cuenta y mes)")
    for b in bloques(filas_ini, "INSERT INTO public.presupuesto_inicial (anio, agencia_id, cuenta_codigo, mes, valor) VALUES"):
        sql.append(b + ";")
    sql.append("")
    sql.append("-- Real del año anterior y criterio de cálculo")
    for b in bloques(filas_ref, "INSERT INTO public.cuenta_agencia_referencia (anio, agencia_id, cuenta_codigo, total_anio_anterior, base_calculo) VALUES"):
        sql.append(b + ";")
    sql.append("")
    sql.append("-- Personal: qué cuenta recibe cada concepto de la nómina")
    sql.append("INSERT INTO public.personal_cuentas (concepto, etiqueta, cuenta_codigo, orden) VALUES")
    sql.append(",\n".join(f"  ({q(k)}, {q(e)}, {q(c)}, {i + 1})" for i, (k, e, c) in enumerate(CONCEPTOS_PERSONAL)))
    sql.append("ON CONFLICT (concepto) DO NOTHING;")
    sql.append("")
    pp = PARAMETROS_PERSONAL
    sql.append(f"INSERT INTO public.parametros_personal (anio, {', '.join(pp)}) VALUES "
               f"({anio}, {', '.join(n(v) for v in pp.values())});")
    sql.append("")

    def opt(v):
        return "NULL" if v is None else n(v)

    sql.append("-- Colaboradores (pestaña COLABORADORES). NULL = se calcula con los parámetros del año.")
    sql.append("INSERT INTO public.colaboradores (anio, agencia_id, nombre, cargo, vacante, sueldo_base, comisiones, "
               "horas_extras, sueldo_basico, orden) VALUES")
    sql.append(",\n".join(
        f"  ({anio},{q(c['agencia_id'])},{q(c['nombre'])},{q(c['cargo'])},{'true' if c['vacante'] else 'false'},"
        f"{n(c['sueldo_base'])},{opt(c['comisiones'])},{opt(c['horas_extras'])},{opt(c['sueldo_basico'])},{c['orden']})"
        for c in colaboradores) + ";")
    sql.append("")

    # Control de cuadre dentro de la base: si algo se perdió en el camino, la
    # migración entera se revierte.
    sql.append("-- Control de cuadre (aborta la migración si no coincide con el Excel)")
    sql.append("DO $$\nDECLARE _v NUMERIC;\nBEGIN")
    for ag in ags:
        for pref in ("5", "4"):
            esperado = sum(sum(c["valores"][ag]) for c in cuentas if c["codigo"].startswith(pref))
            sql.append(
                f"  SELECT COALESCE(sum(valor), 0) INTO _v FROM public.presupuesto_inicial "
                f"WHERE anio = {anio} AND agencia_id = {q(ag)} AND cuenta_codigo LIKE '{pref}.%';\n"
                f"  IF abs(_v - {esperado:.6f}) > 0.01 THEN RAISE EXCEPTION "
                f"'Cuadre {ag} {pref}: % vs {esperado:.2f}', _v; END IF;")
    for ag in ags:
        costo = sum(costo_colaborador(c)["total_mensual"] * 12 for c in colaboradores if c["agencia_id"] == ag)
        cuantos = sum(1 for c in colaboradores if c["agencia_id"] == ag)
        sql.append(
            f"  SELECT COALESCE(sum(valor), 0) INTO _v FROM public.personal_mensual_interno({anio}) WHERE agencia_id = {q(ag)};\n"
            f"  IF abs(_v - {costo:.6f}) > 0.01 THEN RAISE EXCEPTION 'Personal {ag}: % vs {costo:.2f}', _v; END IF;\n"
            f"  IF (SELECT count(*) FROM public.colaboradores WHERE anio = {anio} AND agencia_id = {q(ag)}) <> {cuantos} "
            f"THEN RAISE EXCEPTION 'Personal {ag}: no son {cuantos} colaboradores'; END IF;")
    sql.append("END $$;")
    sql.append("")
    sql.append(f"SELECT public.aprobar_ejercicio({anio});")
    sql.append("")

    version = VERSIONES.get(anio) or input("Versión de la migración (AAAAMMDDhhmmss): ").strip()
    salida = PROYECTO / "supabase" / "migrations" / f"{version}_presupuesto_{anio}.sql"
    salida.write_text("\n".join(sql), encoding="utf-8")
    print(f"OK: {len(cuentas)} cuentas, {len(filas_ini)} valores mensuales, {len(colaboradores)} colaboradores "
          f"-> {salida.relative_to(PROYECTO)}")


if __name__ == "__main__":
    main()
