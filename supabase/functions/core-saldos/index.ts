// Trae del core contable (FBS, SQL Server) los saldos del mes de las cuentas
// 4 y 5, para la pantalla "Cargar reporte". Reemplaza el Excel mensual que TI
// preparaba con un script.
//
// Solo LEE: no guarda nada. La pantalla muestra la vista previa de siempre y,
// al confirmar, guarda por registrar_ejecucion() con la sesión del usuario,
// así que permisos, bitácora y reemplazos siguen igual que con un archivo.
//
// La clave del core vive solo en el servidor (.env.funciones), nunca en el
// navegador:
//   CORE_SQL_SERVIDOR   192.168.0.251
//   CORE_SQL_PUERTO     49707   (puerto TCP de la instancia SQL2019; si se omite, se usa CORE_SQL_INSTANCIA)
//   CORE_SQL_INSTANCIA  SQL2019
//   CORE_SQL_USUARIO    usuario de solo lectura
//   CORE_SQL_CLAVE
//   CORE_SQL_BASE       FBS_LosAndesLatinos

import { puntearCodigo, saldosDelMes } from "./consulta.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

/** Mismas columnas que el Excel "Plan de cuentas <mes>.xlsx" de TI: la pantalla lo lee igual. */
const ENCABEZADO = ["mes", "anio", "Fecha", "Agencia", "Código", "Cod", "Nombre", "Saldo Inicial", "Total Débito", "total_credito", "saldo_final"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY no disponibles");
    const svc = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" };

    const servidor = Deno.env.get("CORE_SQL_SERVIDOR");
    const usuario = Deno.env.get("CORE_SQL_USUARIO");
    const clave = Deno.env.get("CORE_SQL_CLAVE");
    if (!servidor || !usuario || !clave) {
      return json({ error: "La conexión con el sistema contable no está configurada en el servidor. Avise a TI." }, 503);
    }

    // 1. Quién llama
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Falta la sesión" }, 401);
    const resUsuario = await fetch(`${url}/auth/v1/user`, { headers: { apikey: serviceKey, Authorization: authHeader } });
    if (!resUsuario.ok) return json({ error: "Sesión inválida o expirada" }, 401);
    const { id: uid } = await resUsuario.json();

    // 2. Mismos roles que pueden cargar reportes (registrar_ejecucion)
    const tieneRol = async (role: string) => {
      const r = await fetch(`${url}/rest/v1/rpc/has_role`, { method: "POST", headers: svc, body: JSON.stringify({ _user_id: uid, _role: role }) });
      if (!r.ok) throw new Error(`No se pudo verificar el rol (${r.status})`);
      return (await r.json()) === true;
    };
    const [gerencia, contabilidad, jefe] = await Promise.all([tieneRol("gerencia"), tieneRol("contabilidad"), tieneRol("jefe_agencia")]);
    if (!gerencia && !contabilidad && !jefe) return json({ error: "Tu rol no puede cargar reportes" }, 403);

    // 3. Agencias que puede traer: todas, o solo la suya si es jefe de agencia
    const resAg = await fetch(`${url}/rest/v1/agencias?select=id,nombre,codigo_core&activa=eq.true&codigo_core=not.is.null`, { headers: svc });
    if (!resAg.ok) throw new Error(`No se pudieron leer las agencias (${resAg.status})`);
    let agencias: { id: string; nombre: string; codigo_core: number }[] = await resAg.json();
    if (!gerencia && !contabilidad) {
      const resPerfil = await fetch(`${url}/rest/v1/profiles?select=agencia_id&user_id=eq.${uid}`, { headers: svc });
      const propia = resPerfil.ok ? (await resPerfil.json())[0]?.agencia_id : null;
      agencias = agencias.filter((a) => a.id === propia);
    }

    const { anio, mes, agencia } = await req.json();
    if (agencia && agencia !== "varias") agencias = agencias.filter((a) => a.id === agencia);
    if (!agencias.length) return json({ error: "No hay agencias enlazadas con el sistema contable para tu usuario" }, 400);

    // 4. Consulta (solo lectura)
    const puerto = Number(Deno.env.get("CORE_SQL_PUERTO")) || undefined;
    const r = await saldosDelMes(
      {
        servidor, puerto, usuario, clave,
        instancia: Deno.env.get("CORE_SQL_INSTANCIA") || undefined,
        base: Deno.env.get("CORE_SQL_BASE") || "FBS_LosAndesLatinos",
      },
      Number(anio), Number(mes), agencias.map((a) => a.codigo_core),
    );

    const nombreOrg = new Map(agencias.map((a) => [a.codigo_core, a.nombre]));
    const mm = String(mes).padStart(2, "0");
    const filas = [
      ENCABEZADO,
      ...r.filas.map((f) => [
        mm, Number(anio), r.ultimaFecha, nombreOrg.get(f.org) ?? String(f.org),
        puntearCodigo(f.codigo), f.codigo, f.nombre, f.saldoInicial, f.debito, f.credito, f.saldoFinal,
      ]),
    ];
    return json({ filas, ultimaFecha: r.ultimaFecha, agencias: agencias.map((a) => a.id) });
  } catch (e) {
    console.error("core-saldos:", e);
    const msg = e instanceof Error ? e.message : String(e);
    const code = (e as { code?: string })?.code ?? "";
    // Sin detalles internos del core hacia el navegador.
    if (code === "ELOGIN" || /Login failed|inicio de sesi/i.test(msg)) {
      return json({ error: "El sistema contable rechazó el usuario configurado. Avise a TI." }, 502);
    }
    if (["ESOCKET", "ETIMEOUT", "ECONNCLOSED", "EINSTLOOKUP"].includes(code) || /Failed to connect|socket|ECONNREFUSED|getaddrinfo/i.test(msg)) {
      // Una clave equivocada también se ve así: el servidor corta la conexión.
      return json({ error: "No se pudo conectar con el sistema contable (red, puerto o usuario). Avise a TI." }, 502);
    }
    if (code === "EREQUEST") return json({ error: "El sistema contable no aceptó la consulta. Avise a TI." }, 502);
    return json({ error: msg }, 500);
  }
});
