// Prueba las migraciones sin Docker: las aplica en PGlite (Postgres compilado a
// WebAssembly) sobre un esqueleto mínimo de los esquemas auth y storage de
// Supabase, y ejercita las reglas con usuarios de cada rol, igual que llegaría
// una petición por PostgREST (SET ROLE authenticated + request.jwt.claims).
//
//   npm run test:sql
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const db = new PGlite();

const ESQUELETO_SUPABASE = `
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
CREATE TABLE auth.users (id UUID PRIMARY KEY, email TEXT, raw_user_meta_data JSONB DEFAULT '{}');
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$
  SELECT nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub', '')::uuid $$;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
CREATE TABLE storage.buckets (id TEXT PRIMARY KEY, name TEXT, public BOOLEAN, file_size_limit BIGINT, allowed_mime_types TEXT[]);
CREATE TABLE storage.objects (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id TEXT, name TEXT, owner UUID);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON storage.objects TO authenticated;
`;

let fallos = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "  ✓" : "  ✗"} ${msg}`);
  if (!cond) fallos++;
};

const USUARIOS = {
  gerente: "00000000-0000-0000-0000-000000000001",
  contadora: "00000000-0000-0000-0000-000000000002",
  jefeDuran: "00000000-0000-0000-0000-000000000003",
  auditor: "00000000-0000-0000-0000-000000000004",
  admin: "00000000-0000-0000-0000-000000000005",
  sinRol: "00000000-0000-0000-0000-000000000006",
};

/** Ejecuta `sql` como el usuario dado, dentro de una transacción. */
async function como(usuario, sql, params = []) {
  return db.transaction(async (tx) => {
    await tx.query("SET LOCAL ROLE authenticated");
    await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: USUARIOS[usuario], role: "authenticated", email: `${usuario}@coac.test` }),
    ]);
    return tx.query(sql, params);
  });
}

async function falla(usuario, sql, params, esperado, msg) {
  try {
    await como(usuario, sql, params);
    ok(false, `${msg} (no falló)`);
  } catch (e) {
    ok(!esperado || e.message.includes(esperado), `${msg} → "${e.message}"`);
  }
}

const total = async (usuario, where = "") =>
  Number(
    (await como(usuario, `SELECT COALESCE(sum(valor),0)::float8 AS t FROM presupuesto_vigente WHERE anio=2027 ${where}`))
      .rows[0].t,
  );

// ---------------------------------------------------------------------------
await db.exec(ESQUELETO_SUPABASE);
const migraciones = readdirSync(join(RAIZ, "migrations")).filter((f) => f.endsWith(".sql")).sort();
for (const f of migraciones) {
  try {
    await db.exec(readFileSync(join(RAIZ, "migrations", f), "utf8"));
    console.log(`migración aplicada: ${f}`);
  } catch (e) {
    console.error(`FALLÓ ${f}: ${e.message}`);
    process.exit(1);
  }
}

console.log("\nDatos cargados");
const cuadre = (
  await db.query(`SELECT agencia_id, round(sum(valor) FILTER (WHERE cuenta_codigo LIKE '5.%'),2)::text ing,
                         round(sum(valor) FILTER (WHERE cuenta_codigo LIKE '4.%'),2)::text gas
                    FROM presupuesto_vigente GROUP BY 1 ORDER BY 1`)
).rows;
const esperado = { norte: ["907178.02", "660442.28"], duran: ["740427.93", "709227.69"], matriz: ["2004389.54", "2011799.54"] };
for (const r of cuadre) ok(r.ing === esperado[r.agencia_id][0] && r.gas === esperado[r.agencia_id][1], `${r.agencia_id}: ingresos ${r.ing}, gastos ${r.gas}`);
ok((await db.query("SELECT estado FROM ejercicios WHERE anio=2027")).rows[0].estado === "borrador", "ejercicio 2027 en elaboración (Gerencia aún no lo fija)");

// Usuarios y roles
for (const [nombre, id] of Object.entries(USUARIOS)) {
  await db.query("INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ($1, $2, $3)", [
    id, `${nombre}@coac.test`, JSON.stringify({ nombre }),
  ]);
}
await db.exec(`
  INSERT INTO user_roles (user_id, role) VALUES
    ('${USUARIOS.gerente}', 'gerencia'), ('${USUARIOS.contadora}', 'contabilidad'),
    ('${USUARIOS.jefeDuran}', 'jefe_agencia'), ('${USUARIOS.auditor}', 'auditoria'),
    ('${USUARIOS.admin}', 'superadmin');
  UPDATE profiles SET agencia_id = 'duran' WHERE user_id = '${USUARIOS.jefeDuran}';
`);

console.log("\nVisibilidad (RLS)");
const filas = async (u) => Number((await como(u, "SELECT count(DISTINCT agencia_id)::int n FROM presupuesto_vigente")).rows[0].n);
ok((await filas("gerente")) === 3, "gerencia ve las 3 agencias");
ok((await filas("contadora")) === 3, "contabilidad ve las 3 agencias");
ok((await filas("auditor")) === 3, "auditoría ve las 3 agencias");
ok((await filas("jefeDuran")) === 1, "jefe de Durán ve solo su agencia");
ok((await filas("sinRol")) === 0, "usuario sin rol no ve nada");
ok((await filas("admin")) === 0, "superadmin no ve el presupuesto (solo administra accesos)");
ok((await como("jefeDuran", "SELECT count(*)::int n FROM v_presupuesto WHERE agencia_id <> 'duran'")).rows[0].n === 0, "la vista también respeta RLS");

console.log("\nEscritura directa bloqueada");
await falla("gerente", "UPDATE presupuesto_vigente SET valor = 0", [], "permission denied", "gerencia no puede editar el vigente por la API");
await falla("gerente", "UPDATE presupuesto_inicial SET valor = 0", [], "permission denied", "nadie edita el inicial");
await falla("contadora", "INSERT INTO ejecucion_cargas (anio,mes,agencia_id,archivo_nombre,cargado_por) VALUES (2027,1,'norte','x',gen_random_uuid())", [], "permission denied", "contabilidad no inserta cargas directo");
await falla("gerente", "UPDATE ejercicios SET estado='borrador'", [], "permission denied", "el estado del ejercicio no se cambia desde la app");
const tol = await como("gerente", "UPDATE ejercicios SET tolerancia_pct = 7 WHERE anio = 2027 RETURNING tolerancia_pct");
ok(tol.rows.length === 1, "gerencia sí cambia la tolerancia");
const tolC = await como("contadora", "UPDATE ejercicios SET tolerancia_pct = 9 WHERE anio = 2027 RETURNING 1");
ok(tolC.rows.length === 0, "contabilidad no cambia parámetros");
await falla("admin", "INSERT INTO user_roles (user_id, role) VALUES ($1, 'superadmin')", [USUARIOS.sinRol], "", "superadmin no reparte superadmin");
await falla("gerente", "INSERT INTO user_roles (user_id, role) VALUES ($1, 'gerencia')", [USUARIOS.sinRol], "", "gerencia no asigna roles");
await falla("admin", "INSERT INTO user_roles (user_id, role) VALUES ($1, 'contabilidad')", [USUARIOS.gerente], "Segregación", "gerencia + contabilidad en la misma cuenta se rechaza");

console.log("\nPresupuesto en elaboración");
const celda = async (tabla, mes = 1) => Number((await db.query(`SELECT valor::float8 v FROM ${tabla} WHERE anio=2027 AND agencia_id='norte' AND cuenta_codigo='4.1.01.15' AND mes=$1`, [mes])).rows[0].v);
const original = await celda("presupuesto_vigente");
const editar = "SELECT editar_presupuesto_borrador(2027, $1, $2::jsonb) n";
const n = (await como("gerente", editar, ["Ajuste de intereses", JSON.stringify([
  { agencia: "norte", codigo: "4.1.01.15", mes: 1, valor: original + 100 },
  { agencia: "norte", codigo: "4.1.01.15", mes: 2, valor: await celda("presupuesto_vigente", 2) },
])])).rows[0].n;
ok(n === 1, "gerencia edita sin acta (lo que no cambia no cuenta)");
ok(Math.abs((await celda("presupuesto_inicial")) - (original + 100)) < 1e-6 && Math.abs((await celda("presupuesto_vigente")) - (original + 100)) < 1e-6, "en elaboración, inicial y vigente quedan iguales");
const ed = (await como("gerente", "SELECT antes::float8, despues::float8, nota, editado_por_nombre FROM presupuesto_ediciones")).rows;
ok(ed.length === 1 && Math.abs(ed[0].antes - original) < 1e-6 && ed[0].nota === "Ajuste de intereses" && ed[0].editado_por_nombre === "gerente", "el cambio queda en el historial con autor, antes y después");
ok((await como("jefeDuran", "SELECT count(*)::int n FROM presupuesto_ediciones")).rows[0].n === 0, "el jefe de Durán no ve ediciones de Norte");
await falla("contadora", editar, ["x", JSON.stringify([{ agencia: "norte", codigo: "4.1.01.15", mes: 1, valor: 1 }])], "", "contabilidad no edita el presupuesto");
await falla("gerente", editar, ["x", JSON.stringify([{ agencia: "norte", codigo: "4.5", mes: 1, valor: 1 }])], "es de grupo", "no se edita una cuenta de grupo");
await falla("gerente", "DELETE FROM presupuesto_ediciones", [], "permission denied", "el historial no se borra");
await falla("gerente", "SELECT aplicar_reforma(2027,'ajuste','x','{}'::jsonb,'[]'::jsonb)", [], "aprobado", "no hay reformas mientras está en elaboración");
const cargaBorrador = (await como("contadora", "SELECT registrar_ejecucion(2027, 12, 'norte', 'movimiento', 'core.xlsx', NULL, true, '{}'::jsonb, $1::jsonb) id", [JSON.stringify([{ codigo: "4.1.01.15", nombre: "x", valor: 10 }])])).rows[0].id;
ok(!!cargaBorrador, "ya se puede cargar la ejecución mientras está en elaboración");
await como("contadora", "SELECT eliminar_ejecucion($1)", [cargaBorrador]);
const sbAntes = Number((await db.query("SELECT sueldo_basico::float8 v FROM parametros_personal WHERE anio=2027")).rows[0].v);
const persB = await como("gerente", "SELECT aplicar_cambio_personal(2027, 'Sueldo básico tentativo', NULL, $1::jsonb) r", [JSON.stringify([{ accion: "parametros", datos: { sueldo_basico: sbAntes + 10 } }])]);
ok(persB.rows[0].r === null && (await db.query("SELECT count(*)::int n FROM reformas")).rows[0].n === 0, "un cambio de personal en elaboración no pide acta ni crea reforma");
ok((await como("gerente", "SELECT count(*)::int n FROM presupuesto_ediciones WHERE nota='Sueldo básico tentativo'")).rows[0].n > 0, "su efecto en las cuentas 4.5.01 queda en el historial");
await como("gerente", "SELECT aplicar_cambio_personal(2027, 'Vuelve el sueldo básico', NULL, $1::jsonb)", [JSON.stringify([{ accion: "parametros", datos: { sueldo_basico: sbAntes } }])]);
await como("gerente", editar, ["Vuelve al original", JSON.stringify([{ agencia: "norte", codigo: "4.1.01.15", mes: 1, valor: original }])]);
await falla("contadora", "SELECT fijar_presupuesto(2027)", [], "", "contabilidad no fija el presupuesto");
await como("gerente", "SELECT fijar_presupuesto(2027)");
const ej = (await db.query("SELECT estado, aprobado_por_nombre, aprobado_at FROM ejercicios WHERE anio=2027")).rows[0];
ok(ej.estado === "aprobado" && ej.aprobado_por_nombre === "gerente" && !!ej.aprobado_at, "Gerencia lo fija (queda quién y cuándo)");
await falla("gerente", editar, ["x", JSON.stringify([{ agencia: "norte", codigo: "4.1.01.15", mes: 1, valor: 1 }])], "reforma", "fijado, ya no se edita directo");
await falla("gerente", "SELECT reabrir_ejercicio(2027, 'corto')", [], "10 caracteres", "reabrir exige motivo");
await como("gerente", "SELECT reabrir_ejercicio(2027, 'Se fijó antes de revisar Durán')");
ok((await db.query("SELECT estado FROM ejercicios WHERE anio=2027")).rows[0].estado === "borrador", "sin reformas, se puede reabrir");
await como("gerente", "SELECT fijar_presupuesto(2027)");
const cuadre2 = (await db.query(`SELECT agencia_id, round(sum(valor) FILTER (WHERE cuenta_codigo LIKE '5.%'),2)::text ing, round(sum(valor) FILTER (WHERE cuenta_codigo LIKE '4.%'),2)::text gas FROM presupuesto_vigente GROUP BY 1`)).rows;
ok(cuadre2.every((r) => r.ing === esperado[r.agencia_id][0] && r.gas === esperado[r.agencia_id][1]), "tras ir y volver, el presupuesto cuadra igual que el Excel");

console.log("\nReformas");
// Una cuenta de gasto que usen las tres agencias.
const CTA = (await db.query(`SELECT cuenta_codigo c FROM presupuesto_vigente WHERE cuenta_codigo LIKE '4.5.03.%' AND mes=1 AND valor > 200
                              GROUP BY 1 HAVING count(*) = 3 ORDER BY 1 LIMIT 1`)).rows[0].c;
console.log(`  (cuenta de prueba: ${CTA})`);
const lineaDuran = [{ agencia: "duran", codigo: CTA, mes: 3, valor: 0 }];
const vigDuran = Number((await db.query("SELECT valor::float8 v FROM presupuesto_vigente WHERE agencia_id='duran' AND cuenta_codigo=$1 AND mes=3", [CTA])).rows[0].v);
const acta = (path) => ({ organo: "Asamblea General de Representantes", numero: "AG-2027-003", fecha: "2026-12-01", motivo: "Ajuste por incremento en servicios", archivo_path: path, archivo_nombre: "acta.pdf" });
const rpcReforma = "SELECT aplicar_reforma(2027, $1::tipo_reforma, $2, $3::jsonb, $4::jsonb) AS id";

await falla("contadora", rpcReforma, ["ajuste", "x", JSON.stringify(acta("2027/a.pdf")), JSON.stringify(lineaDuran)], "permiso", "contabilidad no aplica reformas");
await falla("gerente", rpcReforma, ["ajuste", "Más servicios", JSON.stringify(acta("2027/no-subida.pdf")), JSON.stringify([{ ...lineaDuran[0], valor: vigDuran + 500 }])], "Adjunta el acta", "sin acta subida no hay reforma");
await falla("gerente", rpcReforma, ["ajuste", "Más servicios", JSON.stringify({ ...acta("2027/a.pdf"), motivo: "corto" }), JSON.stringify([{ ...lineaDuran[0], valor: vigDuran + 500 }])], "motivo", "motivo muy corto");

await falla("contadora", "INSERT INTO storage.objects (bucket_id, name) VALUES ('actas', '2027/a.pdf')", [], "", "contabilidad no sube actas");
await como("gerente", "INSERT INTO storage.objects (bucket_id, name) VALUES ('actas', '2027/a.pdf'), ('actas', '2027/b.pdf'), ('actas', '2027/c.pdf')");

const antes = await total("gerente", "AND agencia_id='duran' AND cuenta_codigo LIKE '4.%'");
const r1 = (await como("gerente", rpcReforma, ["ajuste", "Más servicios", JSON.stringify(acta("2027/a.pdf")), JSON.stringify([{ ...lineaDuran[0], valor: vigDuran + 500 }])])).rows[0].id;
const despues = await total("gerente", "AND agencia_id='duran' AND cuenta_codigo LIKE '4.%'");
ok(Math.abs(despues - antes - 500) < 0.001, `ajuste +500 en Durán: gastos ${antes.toFixed(2)} → ${despues.toFixed(2)}`);
ok((await db.query("SELECT antes::float8 a, despues::float8 d FROM reforma_lineas WHERE reforma_id=$1", [r1])).rows[0].a === vigDuran, "la línea guarda el valor anterior tomado de la base");
await falla("gerente", rpcReforma, ["ajuste", "Otra", JSON.stringify(acta("2027/a.pdf")), JSON.stringify([{ ...lineaDuran[0], valor: 1 }])], "ya respalda", "un acta no respalda dos reformas");

const consolidadoAntes = await total("gerente");
await falla("gerente", rpcReforma, ["traspaso", "Traspaso descuadrado", JSON.stringify(acta("2027/b.pdf")),
  JSON.stringify([{ agencia: "norte", codigo: CTA, mes: 1, valor: 0 }, { agencia: "matriz", codigo: CTA, mes: 1, valor: 999999 }])], "igual", "traspaso que no suma cero se rechaza");
const vN = Number((await db.query("SELECT valor::float8 v FROM presupuesto_vigente WHERE agencia_id='norte' AND cuenta_codigo=$1 AND mes=1", [CTA])).rows[0].v);
const vM = Number((await db.query("SELECT valor::float8 v FROM presupuesto_vigente WHERE agencia_id='matriz' AND cuenta_codigo=$1 AND mes=1", [CTA])).rows[0].v);
const r2 = (await como("gerente", rpcReforma, ["traspaso", "Norte cede 100 a Matriz", JSON.stringify(acta("2027/b.pdf")),
  JSON.stringify([{ agencia: "norte", codigo: CTA, mes: 1, valor: vN - 100 }, { agencia: "matriz", codigo: CTA, mes: 1, valor: vM + 100 }])])).rows[0].id;
ok(Math.abs((await total("gerente")) - consolidadoAntes) < 0.000001, "el traspaso no cambia el consolidado");

const visibleJefe = (await como("jefeDuran", "SELECT id FROM reformas")).rows.map((r) => r.id);
ok(visibleJefe.includes(r1) && !visibleJefe.includes(r2), "el jefe de Durán ve solo las reformas que tocan su agencia");

await falla("gerente", "SELECT anular_reforma($1, 'Se aprobó por error en la asamblea')", [r1], "última", "no se anula una reforma que no es la última");
await como("gerente", "SELECT anular_reforma($1, 'Se aprobó por error en la asamblea')", [r2]);
await como("gerente", "SELECT anular_reforma($1, 'Se aprobó por error en la asamblea')", [r1]);
ok(Math.abs((await total("gerente", "AND agencia_id='duran' AND cuenta_codigo LIKE '4.%'")) - antes) < 0.000001, "anular las dos reformas restaura el presupuesto exacto");
ok((await db.query("SELECT count(*)::int n FROM reformas WHERE estado='anulada'")).rows[0].n === 2, "las reformas quedan como anuladas (no se borran)");

const libre = (await db.query(`SELECT codigo FROM cuentas c WHERE NOT es_grupo AND codigo LIKE '4.%'
  AND NOT EXISTS (SELECT 1 FROM presupuesto_vigente v WHERE v.agencia_id='norte' AND v.cuenta_codigo=c.codigo) ORDER BY 1 LIMIT 1`)).rows[0].codigo;
await como("gerente", rpcReforma, ["ajuste", "Cuenta que Norte no usaba", JSON.stringify(acta("2027/c.pdf")), JSON.stringify([{ agencia: "norte", codigo: libre, mes: 6, valor: 250 }])]);
ok((await db.query("SELECT sum(valor)::float8 t FROM presupuesto_vigente WHERE agencia_id='norte' AND cuenta_codigo=$1", [libre])).rows[0].t === 250,
   `una reforma habilita en Norte la cuenta ${libre}, que no usaba`);

console.log("\nEjecución mensual");
const rpcEjec = "SELECT registrar_ejecucion(2027, $1, 'duran', $2::tipo_valor_ejecucion, 'balance.xlsx', NULL, true, '{}'::jsonb, $3::jsonb, $4) AS id";
const ene = [{ codigo: "4.5.01.05", nombre: "Remuneraciones", valor: 1000 }, { codigo: "5.1.04.05", nombre: "Intereses", valor: 3000 }, { codigo: "4.5.07.90.99", nombre: "Otro no presup.", valor: 50 }];
await falla("auditor", rpcEjec, [1, "movimiento", JSON.stringify(ene), false], "permiso", "auditoría no carga ejecución");
await como("contadora", rpcEjec, [1, "movimiento", JSON.stringify(ene), false]);
await falla("contadora", rpcEjec, [1, "movimiento", JSON.stringify(ene), false], "reemplazar", "cargar dos veces el mismo mes pide confirmación");
await falla("contadora", rpcEjec, [3, "acumulado", JSON.stringify(ene), false], "faltan 1", "un acumulado exige los meses anteriores");
const feb = [{ codigo: "4.5.01.05", nombre: "Remuneraciones", valor: 2300 }, { codigo: "5.1.04.05", nombre: "Intereses", valor: 6500 }];
await como("contadora", rpcEjec, [2, "acumulado", JSON.stringify(feb), false]);
const mov = Object.fromEntries((await como("jefeDuran", "SELECT cuenta_codigo, movimiento::float8 m FROM v_ejecucion WHERE mes=2")).rows.map((r) => [r.cuenta_codigo, r.m]));
ok(mov["4.5.01.05"] === 1300 && mov["5.1.04.05"] === 3500 && mov["4.5.07.90.99"] === -50, `acumulado → movimiento del mes: ${JSON.stringify(mov)}`);
ok((await como("jefeDuran", "SELECT bool_or(NOT en_catalogo) x FROM v_ejecucion WHERE cuenta_codigo='4.5.07.90.99'")).rows[0].x === true, "la cuenta fuera del catálogo se marca como no presupuestada");
await falla("contadora", rpcEjec, [1, "movimiento", JSON.stringify(ene), true], "Elimina primero", "no se reemplaza enero si febrero acumulado depende de él");
ok((await como("auditor", "SELECT count(*)::int n FROM ejecucion_cargas")).rows[0].n === 2, "auditoría ve las cargas");
ok((await como("sinRol", "SELECT count(*)::int n FROM ejecucion_cargas")).rows[0].n === 0, "sin rol no ve cargas");

console.log("\nBitácora");
const bit = (await db.query("SELECT objeto, operacion, usuario_email FROM bitacora_auditoria ORDER BY id")).rows;
ok(bit.some((b) => b.objeto === "reformas" && b.operacion === "INSERT" && b.usuario_email === "gerente@coac.test"), "registra quién aplicó la reforma");
ok(bit.some((b) => b.objeto === "reformas" && b.operacion === "UPDATE"), "registra la anulación");
ok(bit.some((b) => b.objeto === "ejecucion_cargas" && b.usuario_email === "contadora@coac.test"), "registra las cargas");
await falla("gerente", "DELETE FROM bitacora_auditoria", [], "", "nadie borra la bitácora");
ok((await como("auditor", "SELECT count(*)::int n FROM bitacora_auditoria")).rows[0].n > 0, "auditoría lee la bitácora");
ok((await como("contadora", "SELECT count(*)::int n FROM bitacora_auditoria")).rows[0].n === 0, "contabilidad no lee la bitácora");

// ---------------------------------------------------------------------------
console.log("\nBalance del mes por el jefe de agencia");
const rpcJefe = "SELECT registrar_ejecucion(2027, $1, $2, 'movimiento', 'Plan de cuentas.xlsx', NULL, true, '{}'::jsonb, $3::jsonb, $4) AS id";
const marzo = JSON.stringify([{ codigo: "4.5.01.05.05", nombre: "Sueldos", valor: 7100 }]);
await falla("jefeDuran", rpcJefe, [3, "norte", marzo, false], "tu agencia", "el jefe de Durán no carga el reporte de Norte");
const cJefe = (await como("jefeDuran", rpcJefe, [3, "duran", marzo, false])).rows[0].id;
ok(!!cJefe, "el jefe de Durán carga el reporte de su agencia");
await como("jefeDuran", rpcJefe, [3, "duran", marzo, true]);
ok(true, "el jefe puede reemplazar lo que él mismo cargó");
await falla("jefeDuran", rpcJefe, [1, "duran", marzo, true], "Pide a Contabilidad", "el jefe no reemplaza lo que cargó Contabilidad");
const cConta = (await db.query("SELECT id FROM ejecucion_cargas WHERE agencia_id='duran' AND mes=1")).rows[0].id;
await falla("jefeDuran", "SELECT eliminar_ejecucion($1)", [cConta], "Pide a Contabilidad", "el jefe no elimina lo que cargó Contabilidad");
await falla("auditor", rpcJefe, [4, "duran", marzo, false], "permiso", "auditoría no carga reportes");
const cMarzo = (await db.query("SELECT id FROM ejecucion_cargas WHERE agencia_id='duran' AND mes=3")).rows[0].id;
await como("jefeDuran", "SELECT eliminar_ejecucion($1)", [cMarzo]);
ok((await db.query("SELECT count(*)::int n FROM ejecucion_cargas WHERE agencia_id='duran' AND mes=3")).rows[0].n === 0, "el jefe quita su propia carga");

// ---------------------------------------------------------------------------
console.log("\nPersonal (colaboradores)");
const nCol = async (u, w = "") => Number((await como(u, `SELECT count(*)::int n FROM v_colaboradores ${w}`)).rows[0].n);
ok((await nCol("gerente")) === 61, "gerencia ve a los 61 colaboradores");
ok((await nCol("auditor")) === 61, "auditoría ve a los 61 colaboradores");
ok((await nCol("jefeDuran")) === 12 && (await nCol("jefeDuran", "WHERE agencia_id <> 'duran'")) === 0, "el jefe de Durán ve solo a sus 12");
ok((await nCol("contadora")) === 0, "contabilidad no ve nombres ni sueldos");
ok((await nCol("admin")) === 0, "el superadministrador no ve sueldos");
const resumen = async (u) => Object.fromEntries((await como(u, "SELECT agencia_id, colaboradores, costo_anual::float8 c FROM personal_resumen(2027)")).rows.map((r) => [r.agencia_id, r]));
const resC = await resumen("contadora");
ok(Object.keys(resC).length === 3 && resC.norte.colaboradores === 14, "contabilidad sí recibe los totales por agencia");
ok(resC.norte.c.toFixed(2) === "179667.83" && resC.duran.c.toFixed(2) === "154894.65" && resC.matriz.c.toFixed(2) === "658177.61", "costo anual igual al RESUMEN PERSONAL del Excel");
ok(Object.keys(await resumen("jefeDuran")).join() === "duran", "el jefe recibe solo el total de su agencia");
ok(Object.keys(await resumen("admin")).length === 0, "el superadministrador no recibe totales de personal");
const sueldosNorte = Number((await como("contadora", "SELECT sum(valor)::float8 v FROM personal_por_cuenta(2027) WHERE agencia_id='norte' AND cuenta_codigo='4.5.01.05.05'")).rows[0].v);
ok(sueldosNorte.toFixed(2) === "105984.00", "sueldos de Norte por cuenta = presupuesto 4.5.01.05.05");
await falla("gerente", "UPDATE colaboradores SET sueldo_base = 9999", [], "", "nadie cambia sueldos por la API directa");

const personalDuran = () => total("gerente", "AND agencia_id='duran' AND cuenta_codigo LIKE '4.5.01.%'");
const consAntes = await total("gerente");
const pDuranAntes = await personalDuran();
await como("gerente", "INSERT INTO storage.objects (bucket_id, name) VALUES ('actas', '2027/p1.pdf'), ('actas', '2027/p2.pdf')");
const rpcPersonal = "SELECT aplicar_cambio_personal(2027, $1, $2::jsonb, $3::jsonb) AS id";
const nuevo = { accion: "nuevo", datos: { agencia_id: "duran", cargo: "ASESOR CREDITO 3", sueldo_base: 600, mes_ingreso: 7 } };
await falla("contadora", rpcPersonal, ["Nuevo asesor", JSON.stringify(acta("2027/p1.pdf")), JSON.stringify([nuevo])], "permiso", "contabilidad no puede cambiar personal");
await falla("gerente", rpcPersonal, ["Nuevo asesor", JSON.stringify(acta("2027/no-subida.pdf")), JSON.stringify([nuevo])], "Adjunta el acta", "sin acta subida no hay cambio de personal");
ok((await nCol("gerente")) === 61, "el intento fallido no dejó colaboradores a medias");

const salao = (await db.query("SELECT id FROM colaboradores WHERE nombre='SALAO PEREZ GERMAN'")).rows[0].id;
const rp = (await como("gerente", rpcPersonal, ["Asesor nuevo y baja en Durán", JSON.stringify(acta("2027/p1.pdf")),
  JSON.stringify([nuevo, { accion: "baja", id: salao, desde_mes: 10 }])])).rows[0].id;
// Nuevo: 1.054,5554667 × 6 meses (jul-dic). Baja de Salao (600, sueldo básico 500): 3 meses (oct-dic) menos.
const esperadoDif = 1054.5554666667 * 6 - 1054.5554666667 * 3;
const pDuranDesp = await personalDuran();
ok(Math.abs(pDuranDesp - pDuranAntes - esperadoDif) < 0.01, `el presupuesto de personal de Durán sube ${(pDuranDesp - pDuranAntes).toFixed(2)} (esperado ${esperadoDif.toFixed(2)})`);
ok(Math.abs((await total("gerente")) - consAntes - esperadoDif) < 0.01, "el consolidado refleja el cambio");
const lineasP = (await db.query("SELECT DISTINCT cuenta_codigo FROM reforma_lineas WHERE reforma_id=$1", [rp])).rows.length;
ok(lineasP === 9, `la reforma toca las 9 cuentas de personal (${lineasP})`);
const julio = Number((await db.query("SELECT sum(valor)::float8 v FROM personal_mensual_interno(2027) WHERE agencia_id='duran' AND mes=6")).rows[0].v);
const julio7 = Number((await db.query("SELECT sum(valor)::float8 v FROM personal_mensual_interno(2027) WHERE agencia_id='duran' AND mes=7")).rows[0].v);
ok(Math.abs(julio7 - julio - 1054.5555) < 0.01, "el nuevo cuesta desde su mes de ingreso");
ok((await como("jefeDuran", "SELECT count(*)::int n FROM reforma_personal WHERE reforma_id=$1", [rp])).rows[0].n === 2, "el jefe ve los cambios de personal de su agencia");
await falla("gerente", rpcPersonal, ["Sin efecto", JSON.stringify(acta("2027/p2.pdf")), JSON.stringify([{ accion: "modificar", id: salao, datos: { cargo: "ASESOR" } }])], "no modifican el costo", "un cambio sin dinero no genera reforma");
await como("gerente", "SELECT editar_datos_colaborador($1, 'SALAO PEREZ GERMAN', 'ASESOR CREDITO SENIOR')", [salao]);
ok((await db.query("SELECT cargo FROM colaboradores WHERE id=$1", [salao])).rows[0].cargo === "ASESOR CREDITO SENIOR", "nombre y cargo se corrigen sin acta");

await como("gerente", "SELECT anular_reforma($1, 'La asamblea revocó la contratación')", [rp]);
ok(Math.abs((await personalDuran()) - pDuranAntes) < 0.001, "al anular, el presupuesto de personal vuelve exacto");
const sal = (await db.query("SELECT mes_salida, activo, cargo FROM colaboradores WHERE id=$1", [salao])).rows[0];
ok(sal.mes_salida === null && sal.activo && sal.cargo === "ASESOR CREDITO SENIOR", "al anular, la baja se deshace (y se conserva la corrección de cargo)");
ok((await nCol("gerente", "WHERE activo")) === 61, "al anular, el nuevo colaborador deja de contar");
ok((await resumen("gerente")).duran.c.toFixed(2) === "154894.65", "el costo de Durán vuelve al del Excel");

const rpar = (await como("gerente", rpcPersonal, ["Sueldo básico 2027", JSON.stringify(acta("2027/p2.pdf")), JSON.stringify([{ accion: "parametros", datos: { sueldo_basico: 510 } }])])).rows[0].id;
const d14 = Number((await db.query("SELECT sum(l.despues - l.antes)::float8 v FROM reforma_lineas l WHERE reforma_id=$1", [rpar])).rows[0].v);
ok(Math.abs(d14 - 13 * 10 / 12 * 12) < 0.01, `cambiar el sueldo básico mueve solo el décimo cuarto de quienes usan el del año (${d14.toFixed(2)})`);
await como("gerente", "SELECT anular_reforma($1, 'Se aplicó con el valor equivocado')", [rpar]);
ok(Number((await db.query("SELECT sueldo_basico::float8 v FROM parametros_personal WHERE anio=2027")).rows[0].v) === 500, "al anular, el parámetro vuelve");

ok((await como("admin", "SELECT count(*)::int n FROM bitacora_auditoria WHERE objeto='colaboradores'")).rows[0].n === 0, "el superadministrador no ve sueldos en la bitácora");
ok((await como("gerente", "SELECT count(*)::int n FROM bitacora_auditoria WHERE objeto='colaboradores' AND operacion='UPDATE'")).rows[0].n > 0, "gerencia ve los cambios de personal en la bitácora");

await falla("gerente", "SELECT reabrir_ejercicio(2027, 'Quiero cambiar todo de nuevo')", [], "reformas", "con reformas ya no se puede reabrir");

console.log("\nEnlace con el core y cuentas solo total");
const core = Object.fromEntries((await db.query("SELECT id, codigo_core FROM agencias")).rows.map((r) => [r.id, r.codigo_core]));
ok(core.matriz === 1 && core.norte === 27885 && core.duran === 70031, "cada agencia tiene su código del core (1 / 27885 / 70031)");
const g = (await db.query("SELECT es_grupo, solo_total FROM cuentas WHERE codigo='5.1.03.15'")).rows[0];
ok(g?.es_grupo && g?.solo_total, "5.1.03.15 está como grupo 'solo total'");
ok((await db.query("SELECT count(*)::int n FROM cuentas WHERE codigo LIKE '5.1.03.15.%' AND NOT es_grupo")).rows[0].n === 12, "sus 12 cuentas por cooperativa siguen con su presupuesto");
await falla("gerente", "UPDATE cuentas SET solo_total = true WHERE codigo = '5.1.03.15.10'", [], "cuentas_solo_total_en_grupo", "solo un grupo puede ser 'solo total'");
await como("jefeDuran", "UPDATE cuentas SET solo_total = false WHERE codigo = '5.1.03.15'");
ok((await db.query("SELECT solo_total FROM cuentas WHERE codigo='5.1.03.15'")).rows[0].solo_total === true, "un jefe de agencia no puede cambiarlo");
await como("gerente", "UPDATE cuentas SET solo_total = false WHERE codigo = '5.1.03.15'");
ok((await db.query("SELECT solo_total FROM cuentas WHERE codigo='5.1.03.15'")).rows[0].solo_total === false, "Gerencia puede quitarlo");
ok((await como("gerente", "SELECT count(*)::int n FROM bitacora_auditoria WHERE objeto='cuentas' AND operacion='UPDATE'")).rows[0].n > 0, "el cambio queda en la bitácora");

console.log(fallos ? `\n${fallos} prueba(s) fallaron` : "\nTodas las pruebas de base de datos pasaron");
process.exit(fallos ? 1 : 0);
