-- ============================================================
-- SISTEMA DE PRESUPUESTO — ESQUEMA BASE
--
-- Modelo:
--  * ejercicios: un año presupuestario (2027, 2028, ...). Todo cuelga del año,
--    así el sistema sirve para los presupuestos siguientes sin cambios.
--  * agencias y cuentas: catálogos. Agregar una agencia o una cuenta contable
--    es insertar una fila, no tocar código.
--  * presupuesto_inicial: lo aprobado por la Asamblea. Inmutable una vez que
--    el ejercicio pasa a 'aprobado'.
--  * presupuesto_vigente: inicial + reformas. Solo cambia por las funciones
--    aplicar_reforma() y anular_reforma(), que exigen el acta.
--  * Los valores van por mes en formato largo (una fila por mes) para poder
--    sumar con SQL; la vista v_presupuesto los entrega en arreglos de 12.
--
-- Seguridad: RLS en todas las tablas. Los jefes de agencia solo ven su
-- agencia; Gerencia, Contabilidad y Auditoría ven todo. Nadie escribe el
-- presupuesto ni la ejecución por la API directa: solo por funciones.
-- ============================================================

-- ------------------------------------------------------------
-- Tipos
-- ------------------------------------------------------------
CREATE TYPE public.app_role AS ENUM ('superadmin', 'gerencia', 'contabilidad', 'jefe_agencia', 'auditoria');
CREATE TYPE public.estado_ejercicio AS ENUM ('borrador', 'aprobado', 'cerrado');
CREATE TYPE public.tipo_reforma AS ENUM ('ajuste', 'traspaso');
CREATE TYPE public.estado_reforma AS ENUM ('aplicada', 'anulada');
CREATE TYPE public.tipo_valor_ejecucion AS ENUM ('movimiento', 'acumulado');

CREATE OR REPLACE FUNCTION public.tocar_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------
-- Catálogos
-- ------------------------------------------------------------
CREATE TABLE public.agencias (
  id         TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9_]+$'),
  nombre     TEXT NOT NULL UNIQUE,
  color      TEXT NOT NULL DEFAULT '#206c31' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  orden      INT  NOT NULL DEFAULT 0,
  activa     BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.agencias IS 'Agencias de la cooperativa. Cada una tiene su propio presupuesto.';

CREATE TABLE public.cuentas (
  codigo     TEXT PRIMARY KEY CHECK (codigo ~ '^[45](\.[0-9]+)*$'),
  nombre     TEXT NOT NULL,
  -- Grupos y subgrupos (4.5, 4.5.01) solo dan nombre a los totales; el
  -- presupuesto se asigna a cuentas de movimiento.
  es_grupo   BOOLEAN NOT NULL DEFAULT false,
  tipo       TEXT GENERATED ALWAYS AS (CASE WHEN left(codigo, 1) = '5' THEN 'ingreso' ELSE 'gasto' END) STORED,
  activa     BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.cuentas IS 'Plan de cuentas de resultados (4 gastos, 5 ingresos) catálogo SEPS.';

CREATE TABLE public.ejercicios (
  anio                INT PRIMARY KEY CHECK (anio BETWEEN 2020 AND 2100),
  estado              estado_ejercicio NOT NULL DEFAULT 'borrador',
  descripcion         TEXT,
  fuente              TEXT,
  -- Parámetros de seguimiento (los edita Gerencia)
  tolerancia_pct      NUMERIC(5,2)  NOT NULL DEFAULT 5 CHECK (tolerancia_pct BETWEEN 0 AND 100),
  activos_promedio    NUMERIC(18,2) CHECK (activos_promedio IS NULL OR activos_promedio > 0),
  patrimonio_promedio NUMERIC(18,2) CHECK (patrimonio_promedio IS NULL OR patrimonio_promedio > 0),
  aprobado_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER ejercicios_updated_at BEFORE UPDATE ON public.ejercicios
  FOR EACH ROW EXECUTE FUNCTION public.tocar_updated_at();

-- ------------------------------------------------------------
-- Presupuesto
-- ------------------------------------------------------------
CREATE TABLE public.presupuesto_inicial (
  anio          INT      NOT NULL REFERENCES public.ejercicios(anio),
  agencia_id    TEXT     NOT NULL REFERENCES public.agencias(id),
  cuenta_codigo TEXT     NOT NULL REFERENCES public.cuentas(codigo),
  mes           SMALLINT NOT NULL CHECK (mes BETWEEN 1 AND 12),
  valor         NUMERIC(18,6) NOT NULL DEFAULT 0,
  PRIMARY KEY (anio, agencia_id, cuenta_codigo, mes)
);
COMMENT ON TABLE public.presupuesto_inicial IS 'Presupuesto aprobado por la Asamblea, sin redondear. Inmutable con el ejercicio aprobado.';

CREATE TABLE public.presupuesto_vigente (
  anio          INT      NOT NULL REFERENCES public.ejercicios(anio),
  agencia_id    TEXT     NOT NULL REFERENCES public.agencias(id),
  cuenta_codigo TEXT     NOT NULL REFERENCES public.cuentas(codigo),
  mes           SMALLINT NOT NULL CHECK (mes BETWEEN 1 AND 12),
  valor         NUMERIC(18,6) NOT NULL DEFAULT 0,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (anio, agencia_id, cuenta_codigo, mes)
);
COMMENT ON TABLE public.presupuesto_vigente IS 'Presupuesto codificado: inicial + reformas. Solo cambia por aplicar_reforma()/anular_reforma().';
CREATE INDEX presupuesto_vigente_cuenta_idx ON public.presupuesto_vigente (cuenta_codigo);

CREATE TABLE public.cuenta_agencia_referencia (
  anio                INT  NOT NULL REFERENCES public.ejercicios(anio),
  agencia_id          TEXT NOT NULL REFERENCES public.agencias(id),
  cuenta_codigo       TEXT NOT NULL REFERENCES public.cuentas(codigo),
  total_anio_anterior NUMERIC(18,6) NOT NULL DEFAULT 0,
  base_calculo        TEXT,
  PRIMARY KEY (anio, agencia_id, cuenta_codigo)
);
COMMENT ON TABLE public.cuenta_agencia_referencia IS 'Real del año anterior (real + proyección) y criterio con que se calculó cada cuenta.';

-- El presupuesto aprobado no se toca. Mantenimiento como administrador de la
-- base (sin sesión de la aplicación) puede corregir una carga, igual que en RRHH.
CREATE OR REPLACE FUNCTION public.proteger_presupuesto_inicial()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  _anio  INT := COALESCE(NEW.anio, OLD.anio);
  _rol   TEXT := nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role';
BEGIN
  IF _rol IN ('authenticated', 'anon')
     AND (SELECT estado FROM public.ejercicios WHERE anio = _anio) <> 'borrador' THEN
    RAISE EXCEPTION 'El presupuesto inicial de % ya fue aprobado y no se puede modificar. Los cambios se hacen con una reforma.', _anio;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
CREATE TRIGGER proteger_presupuesto_inicial
  BEFORE INSERT OR UPDATE OR DELETE ON public.presupuesto_inicial
  FOR EACH ROW EXECUTE FUNCTION public.proteger_presupuesto_inicial();

-- ------------------------------------------------------------
-- Reformas presupuestarias
-- ------------------------------------------------------------
CREATE TABLE public.reformas (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  anio                INT  NOT NULL REFERENCES public.ejercicios(anio),
  numero              INT  NOT NULL,
  tipo                tipo_reforma   NOT NULL,
  estado              estado_reforma NOT NULL DEFAULT 'aplicada',
  descripcion         TEXT NOT NULL,
  acta_organo         TEXT NOT NULL,
  acta_numero         TEXT NOT NULL CHECK (length(trim(acta_numero)) > 0),
  acta_fecha          DATE NOT NULL,
  motivo              TEXT NOT NULL CHECK (length(trim(motivo)) >= 10),
  acta_archivo_path   TEXT NOT NULL,
  acta_archivo_nombre TEXT NOT NULL,
  creado_por          UUID NOT NULL,
  creado_por_nombre   TEXT,
  creado_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  anulado_por         UUID,
  anulado_por_nombre  TEXT,
  anulado_at          TIMESTAMPTZ,
  motivo_anulacion    TEXT,
  UNIQUE (anio, numero)
);
COMMENT ON TABLE public.reformas IS 'Cambios al presupuesto aprobado, cada uno respaldado por un acta.';

CREATE TABLE public.reforma_lineas (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reforma_id    UUID NOT NULL REFERENCES public.reformas(id) ON DELETE RESTRICT,
  agencia_id    TEXT NOT NULL REFERENCES public.agencias(id),
  cuenta_codigo TEXT NOT NULL REFERENCES public.cuentas(codigo),
  mes           SMALLINT NOT NULL CHECK (mes BETWEEN 1 AND 12),
  antes         NUMERIC(18,6) NOT NULL,
  despues       NUMERIC(18,6) NOT NULL,
  UNIQUE (reforma_id, agencia_id, cuenta_codigo, mes)
);
CREATE INDEX reforma_lineas_reforma_idx ON public.reforma_lineas (reforma_id);
CREATE INDEX reforma_lineas_agencia_idx ON public.reforma_lineas (agencia_id);

-- ------------------------------------------------------------
-- Ejecución real (reporte mensual de contabilidad)
-- ------------------------------------------------------------
CREATE TABLE public.ejecucion_cargas (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  anio               INT  NOT NULL REFERENCES public.ejercicios(anio),
  mes                SMALLINT NOT NULL CHECK (mes BETWEEN 1 AND 12),
  agencia_id         TEXT NOT NULL REFERENCES public.agencias(id),
  tipo_valor         tipo_valor_ejecucion NOT NULL DEFAULT 'movimiento',
  archivo_nombre     TEXT NOT NULL,
  archivo_path       TEXT,
  signo_invertido    BOOLEAN NOT NULL DEFAULT false,
  resumen            JSONB NOT NULL DEFAULT '{}'::jsonb,
  cargado_por        UUID NOT NULL,
  cargado_por_nombre TEXT,
  cargado_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (anio, mes, agencia_id)
);
COMMENT ON TABLE public.ejecucion_cargas IS 'Un reporte contable mensual cargado por agencia.';

CREATE TABLE public.ejecucion_valores (
  carga_id      UUID NOT NULL REFERENCES public.ejecucion_cargas(id) ON DELETE CASCADE,
  -- Sin FK a cuentas: el reporte puede traer cuentas que no están en el
  -- presupuesto, y justamente hay que mostrarlas como "no presupuestadas".
  cuenta_codigo TEXT NOT NULL CHECK (cuenta_codigo ~ '^[45](\.[0-9]+)*$'),
  cuenta_nombre TEXT,
  valor         NUMERIC(18,6) NOT NULL,   -- como vino en el reporte (ya con el signo corregido)
  movimiento    NUMERIC(18,6) NOT NULL DEFAULT 0, -- movimiento del mes (si el reporte es acumulado, se resta lo anterior)
  PRIMARY KEY (carga_id, cuenta_codigo)
);
CREATE INDEX ejecucion_valores_cuenta_idx ON public.ejecucion_valores (cuenta_codigo);

-- ------------------------------------------------------------
-- Usuarios, perfiles y roles
-- ------------------------------------------------------------
CREATE TABLE public.profiles (
  user_id    UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  nombre     TEXT NOT NULL DEFAULT '',
  email      TEXT,
  -- Solo para jefes de agencia: la agencia cuyo presupuesto pueden ver.
  agencia_id TEXT REFERENCES public.agencias(id),
  activo     BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER profiles_updated_at BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.tocar_updated_at();

CREATE TABLE public.user_roles (
  id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role    app_role NOT NULL,
  UNIQUE (user_id, role)
);

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.profiles (user_id, nombre, email)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'nombre', ''), NEW.email)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Segregación de funciones: quien aprueba reformas (Gerencia) no carga la
-- ejecución (Contabilidad); Auditoría solo lee; el superadministrador solo
-- administra cuentas de acceso y no opera.
CREATE OR REPLACE FUNCTION public.validar_roles_compatibles()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _choque app_role;
BEGIN
  SELECT r.role INTO _choque
    FROM public.user_roles r
   WHERE r.user_id = NEW.user_id
     AND r.id <> NEW.id
     AND (
       NEW.role = 'superadmin' OR r.role = 'superadmin' OR
       (NEW.role = 'gerencia'     AND r.role IN ('contabilidad', 'auditoria')) OR
       (NEW.role = 'contabilidad' AND r.role IN ('gerencia', 'auditoria')) OR
       (NEW.role = 'auditoria'    AND r.role IN ('gerencia', 'contabilidad', 'jefe_agencia')) OR
       (NEW.role = 'jefe_agencia' AND r.role = 'auditoria')
     )
   LIMIT 1;
  IF _choque IS NOT NULL THEN
    RAISE EXCEPTION 'Segregación de funciones: los roles % y % no pueden estar en la misma cuenta', NEW.role, _choque;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER validar_roles_compatibles
  BEFORE INSERT OR UPDATE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.validar_roles_compatibles();

-- ------------------------------------------------------------
-- Funciones de permisos (se usan en RLS y en las funciones de negocio)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role app_role)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
      JOIN public.profiles p ON p.user_id = ur.user_id
     WHERE ur.user_id = _user_id AND ur.role = _role AND p.activo
  )
$$;

CREATE OR REPLACE FUNCTION public.tiene_algun_rol()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur JOIN public.profiles p ON p.user_id = ur.user_id
     WHERE ur.user_id = auth.uid() AND p.activo
  )
$$;

CREATE OR REPLACE FUNCTION public.ve_todas_las_agencias()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(auth.uid(), 'gerencia')
      OR public.has_role(auth.uid(), 'contabilidad')
      OR public.has_role(auth.uid(), 'auditoria')
$$;

CREATE OR REPLACE FUNCTION public.puede_ver_agencia(_agencia TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.ve_todas_las_agencias()
      OR (public.has_role(auth.uid(), 'jefe_agencia')
          AND _agencia = (SELECT agencia_id FROM public.profiles WHERE user_id = auth.uid()))
$$;

CREATE OR REPLACE FUNCTION public.nombre_usuario_actual()
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(nullif(nombre, ''), email) FROM public.profiles WHERE user_id = auth.uid()
$$;

-- ------------------------------------------------------------
-- RLS
-- ------------------------------------------------------------
ALTER TABLE public.agencias                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cuentas                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ejercicios                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.presupuesto_inicial       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.presupuesto_vigente       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cuenta_agencia_referencia ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reformas                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reforma_lineas            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ejecucion_cargas          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ejecucion_valores         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles                ENABLE ROW LEVEL SECURITY;

-- Por defecto nada para anon; authenticated solo lee lo que la política deja.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON
  public.presupuesto_inicial, public.presupuesto_vigente, public.cuenta_agencia_referencia,
  public.reformas, public.reforma_lineas,
  public.ejecucion_cargas, public.ejecucion_valores
FROM authenticated;

-- Catálogos: los lee cualquier usuario con rol.
CREATE POLICY "Usuarios con rol leen agencias" ON public.agencias FOR SELECT TO authenticated USING (public.tiene_algun_rol());
CREATE POLICY "Usuarios con rol leen cuentas" ON public.cuentas FOR SELECT TO authenticated USING (public.tiene_algun_rol());
CREATE POLICY "Usuarios con rol leen ejercicios" ON public.ejercicios FOR SELECT TO authenticated USING (public.tiene_algun_rol());

-- Gerencia mantiene el catálogo (agregar cuentas o agencias nuevas).
CREATE POLICY "Gerencia agrega cuentas" ON public.cuentas FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'gerencia'));
CREATE POLICY "Gerencia edita cuentas" ON public.cuentas FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'gerencia'));
CREATE POLICY "Gerencia agrega agencias" ON public.agencias FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'gerencia'));
CREATE POLICY "Gerencia edita agencias" ON public.agencias FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'gerencia'));
REVOKE DELETE ON public.cuentas, public.agencias FROM authenticated;

-- Parámetros de seguimiento: Gerencia, y solo esas columnas (el estado del
-- ejercicio no se cambia desde la aplicación).
REVOKE INSERT, UPDATE, DELETE ON public.ejercicios FROM authenticated;
GRANT UPDATE (tolerancia_pct, activos_promedio, patrimonio_promedio) ON public.ejercicios TO authenticated;
CREATE POLICY "Gerencia edita parametros" ON public.ejercicios FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'gerencia'));

-- Presupuesto y ejecución: por agencia.
CREATE POLICY "Lee presupuesto inicial de su agencia" ON public.presupuesto_inicial FOR SELECT TO authenticated USING (public.puede_ver_agencia(agencia_id));
CREATE POLICY "Lee presupuesto vigente de su agencia" ON public.presupuesto_vigente FOR SELECT TO authenticated USING (public.puede_ver_agencia(agencia_id));
CREATE POLICY "Lee referencia de su agencia" ON public.cuenta_agencia_referencia FOR SELECT TO authenticated USING (public.puede_ver_agencia(agencia_id));
CREATE POLICY "Lee lineas de reforma de su agencia" ON public.reforma_lineas FOR SELECT TO authenticated USING (public.puede_ver_agencia(agencia_id));
CREATE POLICY "Lee reformas que afectan su agencia" ON public.reformas FOR SELECT TO authenticated USING (
  public.ve_todas_las_agencias()
  OR EXISTS (SELECT 1 FROM public.reforma_lineas l WHERE l.reforma_id = reformas.id AND public.puede_ver_agencia(l.agencia_id))
);
CREATE POLICY "Lee cargas de su agencia" ON public.ejecucion_cargas FOR SELECT TO authenticated USING (public.puede_ver_agencia(agencia_id));
CREATE POLICY "Lee ejecucion de su agencia" ON public.ejecucion_valores FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.ejecucion_cargas c WHERE c.id = carga_id AND public.puede_ver_agencia(c.agencia_id))
);

-- Perfiles y roles: cada uno ve lo suyo; el superadministrador administra.
CREATE POLICY "Ve su perfil" ON public.profiles FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'superadmin'));
CREATE POLICY "Superadmin edita perfiles" ON public.profiles FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'superadmin'));
CREATE POLICY "Ve sus roles" ON public.user_roles FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'superadmin'));
-- superadmin se otorga a mano en la base, nunca desde la pantalla.
CREATE POLICY "Superadmin asigna roles" ON public.user_roles FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'superadmin') AND role <> 'superadmin');
CREATE POLICY "Superadmin quita roles" ON public.user_roles FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'superadmin') AND role <> 'superadmin');
REVOKE UPDATE ON public.user_roles FROM authenticated;
REVOKE INSERT, DELETE ON public.profiles FROM authenticated;

-- ------------------------------------------------------------
-- Vistas para la aplicación (respetan RLS de quien consulta)
-- ------------------------------------------------------------
CREATE VIEW public.v_presupuesto WITH (security_invoker = true) AS
SELECT v.anio,
       v.agencia_id,
       v.cuenta_codigo,
       array_agg(COALESCE(i.valor, 0) ORDER BY v.mes) AS inicial,
       array_agg(v.valor ORDER BY v.mes)              AS vigente,
       COALESCE(max(r.total_anio_anterior), 0)        AS total_anio_anterior,
       max(r.base_calculo)                            AS base_calculo
  FROM public.presupuesto_vigente v
  LEFT JOIN public.presupuesto_inicial i
         ON i.anio = v.anio AND i.agencia_id = v.agencia_id AND i.cuenta_codigo = v.cuenta_codigo AND i.mes = v.mes
  LEFT JOIN public.cuenta_agencia_referencia r
         ON r.anio = v.anio AND r.agencia_id = v.agencia_id AND r.cuenta_codigo = v.cuenta_codigo
 GROUP BY v.anio, v.agencia_id, v.cuenta_codigo;
COMMENT ON VIEW public.v_presupuesto IS 'Presupuesto por agencia y cuenta: arreglos de 12 meses (inicial y vigente).';

CREATE VIEW public.v_ejecucion WITH (security_invoker = true) AS
SELECT c.anio, c.mes, c.agencia_id, v.cuenta_codigo, v.cuenta_nombre, v.movimiento,
       (cu.codigo IS NOT NULL AND NOT cu.es_grupo) AS en_catalogo
  FROM public.ejecucion_valores v
  JOIN public.ejecucion_cargas c ON c.id = v.carga_id
  LEFT JOIN public.cuentas cu ON cu.codigo = v.cuenta_codigo;
COMMENT ON VIEW public.v_ejecucion IS 'Movimiento real del mes por agencia y cuenta.';

GRANT SELECT ON public.v_presupuesto, public.v_ejecucion TO authenticated;
