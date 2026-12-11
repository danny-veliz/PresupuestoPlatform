// Crea una cuenta del sistema de presupuesto y le asigna roles de una vez.
//
// No hay registro público. Toda alta entra por acá y solo si quien llama es
// superadmin; eso se verifica contra la base con service role, nunca contra lo
// que diga el cliente. Igual que admin-create-user del sistema de nómina.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const ROLES_PERMITIDOS = ["gerencia", "contabilidad", "jefe_agencia", "auditoria"];
// Igual que el trigger validar_roles_compatibles: se corta antes de crear la cuenta.
const INCOMPATIBLES: [string, string][] = [
  ["gerencia", "contabilidad"], ["gerencia", "auditoria"], ["contabilidad", "auditoria"], ["jefe_agencia", "auditoria"],
];
const LARGO_MINIMO_CLAVE = 8;

const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY no disponibles");
    const svc = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" };

    // 1. Quién llama
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Falta la sesión de quien solicita el alta" }, 401);
    const resUsuario = await fetch(`${url}/auth/v1/user`, { headers: { apikey: serviceKey, Authorization: authHeader } });
    if (!resUsuario.ok) return json({ error: "Sesión inválida o expirada" }, 401);
    const solicitante = await resUsuario.json();

    // 2. ¿Es superadmin activo?
    const resRol = await fetch(
      `${url}/rest/v1/rpc/has_role`,
      { method: "POST", headers: svc, body: JSON.stringify({ _user_id: solicitante.id, _role: "superadmin" }) },
    );
    if (!resRol.ok) throw new Error(`No se pudo verificar el rol (${resRol.status})`);
    if ((await resRol.json()) !== true) return json({ error: "Solo el superadministrador puede crear cuentas" }, 403);

    // 3. Validar
    const { email, password, nombre, agencia, roles } = await req.json();
    if (!email?.trim() || !password || !nombre?.trim()) return json({ error: "Correo, nombre y contraseña son obligatorios" }, 400);
    if (password.length < LARGO_MINIMO_CLAVE) return json({ error: `La contraseña debe tener al menos ${LARGO_MINIMO_CLAVE} caracteres` }, 400);
    if (!Array.isArray(roles) || roles.length === 0) return json({ error: "Hay que asignar al menos un rol" }, 400);
    const invalidos = roles.filter((r: string) => !ROLES_PERMITIDOS.includes(r));
    if (invalidos.length) return json({ error: `Rol no permitido: ${invalidos.join(", ")}` }, 400);
    const choque = INCOMPATIBLES.find(([a, b]) => roles.includes(a) && roles.includes(b));
    if (choque) return json({ error: `Segregación de funciones: ${choque[0]} y ${choque[1]} no pueden estar en la misma cuenta` }, 400);
    if (roles.includes("jefe_agencia") && !agencia) return json({ error: "Un jefe de agencia necesita su agencia" }, 400);

    // 4. Crear la cuenta (confirmada: entra directo con la clave que se le entrega)
    const resAlta = await fetch(`${url}/auth/v1/admin/users`, {
      method: "POST",
      headers: svc,
      body: JSON.stringify({ email: email.trim(), password, email_confirm: true, user_metadata: { nombre: nombre.trim() } }),
    });
    if (!resAlta.ok) {
      const detalle = await resAlta.text();
      if (resAlta.status === 422 || detalle.includes("already been registered")) return json({ error: "Ese correo ya tiene una cuenta" }, 409);
      throw new Error(`No se pudo crear la cuenta (${resAlta.status}): ${detalle}`);
    }
    const nuevo = await resAlta.json();

    // 5. Roles y perfil; si falla, se borra la cuenta para no dejarla a medias.
    try {
      const r = await fetch(`${url}/rest/v1/user_roles`, {
        method: "POST", headers: svc, body: JSON.stringify(roles.map((role: string) => ({ user_id: nuevo.id, role }))),
      });
      if (!r.ok) throw new Error(`No se pudieron asignar los roles: ${await r.text()}`);
      const p = await fetch(`${url}/rest/v1/profiles?user_id=eq.${nuevo.id}`, {
        method: "PATCH", headers: svc, body: JSON.stringify({ nombre: nombre.trim(), agencia_id: agencia || null }),
      });
      if (!p.ok) throw new Error(`No se pudo completar el perfil: ${await p.text()}`);
    } catch (e) {
      await fetch(`${url}/auth/v1/admin/users/${nuevo.id}`, { method: "DELETE", headers: svc });
      throw e;
    }
    return json({ user_id: nuevo.id, email: nuevo.email });
  } catch (error) {
    console.error("Error en admin-crear-usuario:", error);
    return json({ error: error instanceof Error ? error.message : "Error desconocido" }, 500);
  }
});
