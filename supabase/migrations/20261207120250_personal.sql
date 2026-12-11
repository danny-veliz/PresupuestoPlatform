-- ============================================================
-- PERSONAL (pestaña COLABORADORES del Excel consolidado)
--
-- Cada colaborador se presupuesta con las fórmulas de la hoja PERSONAL:
--
--   comisiones      = sueldo base × % comisión            (o valor propio)
--   horas extras    = comisiones × % horas extras          (o valor propio)
--   base imponible  = sueldo + comisiones + horas extras
--   aporte patronal = base × 12,15 %       fondo de reserva = base × 8,33 %
--   décimo tercero  = base ÷ 12            décimo cuarto    = sueldo básico ÷ 12
--   vacaciones      = base ÷ 24            SECAP-IECE       = base × 1 %
--   total mensual   = base + aporte + fondo + décimos + vacaciones + SECAP
--
-- Cada concepto alimenta una cuenta del grupo 4.5.01 (tabla personal_cuentas),
-- mes a mes, desde el mes de ingreso hasta el de salida.
--
-- Nombres y sueldos son datos sensibles:
--   * Gerencia y Auditoría ven a todos; el jefe de agencia, solo a su personal.
--   * Contabilidad y el resto solo reciben totales (personal_resumen,
--     personal_por_cuenta).
--   * Nadie escribe directo: un cambio de personal que mueve dinero es una
--     reforma con acta (aplicar_cambio_personal) y se revierte al anularla.
-- ============================================================

CREATE TABLE public.parametros_personal (
  anio                 INT PRIMARY KEY REFERENCES public.ejercicios(anio),
  sueldo_basico        NUMERIC(18,6) NOT NULL,              -- sueldo básico unificado del año (décimo cuarto)
  pct_comision         NUMERIC(9,6)  NOT NULL DEFAULT 0.20, -- sobre el sueldo base
  pct_horas_extras     NUMERIC(9,6)  NOT NULL DEFAULT 0.30, -- sobre las comisiones
  pct_aporte_patronal  NUMERIC(9,6)  NOT NULL DEFAULT 0.1215,
  pct_fondo_reserva    NUMERIC(9,6)  NOT NULL DEFAULT 0.0833,
  pct_secap            NUMERIC(9,6)  NOT NULL DEFAULT 0.01,
  divisor_vacaciones   NUMERIC(9,6)  NOT NULL DEFAULT 24 CHECK (divisor_vacaciones > 0),
  updated_at           TIMESTAMPTZ   NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.parametros_personal IS 'Porcentajes y sueldo básico con que se calcula el costo de cada colaborador.';

CREATE TABLE public.colaboradores (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  anio           INT  NOT NULL REFERENCES public.ejercicios(anio),
  agencia_id     TEXT NOT NULL REFERENCES public.agencias(id),
  nombre         TEXT NOT NULL CHECK (length(trim(nombre)) > 0),
  cargo          TEXT NOT NULL CHECK (length(trim(cargo)) > 0),
  vacante        BOOLEAN NOT NULL DEFAULT false,          -- puesto por contratar
  sueldo_base    NUMERIC(18,6) NOT NULL CHECK (sueldo_base >= 0),
  comisiones     NUMERIC(18,6) CHECK (comisiones >= 0),   -- NULL = sueldo × % comisión
  horas_extras   NUMERIC(18,6) CHECK (horas_extras >= 0), -- NULL = comisiones × % horas extras
  sueldo_basico  NUMERIC(18,6) CHECK (sueldo_basico >= 0),-- NULL = el del año
  mes_ingreso    INT  NOT NULL DEFAULT 1 CHECK (mes_ingreso BETWEEN 1 AND 12),
  mes_salida     INT  CHECK (mes_salida BETWEEN 1 AND 12), -- último mes con costo; NULL = todo el año
  activo         BOOLEAN NOT NULL DEFAULT true,
  orden          INT  NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (mes_salida IS NULL OR mes_salida >= mes_ingreso)
);
CREATE INDEX colaboradores_anio_agencia ON public.colaboradores (anio, agencia_id);
CREATE TRIGGER tocar_updated_at BEFORE UPDATE ON public.colaboradores
  FOR EACH ROW EXECUTE FUNCTION public.tocar_updated_at();
CREATE TRIGGER tocar_updated_at BEFORE UPDATE ON public.parametros_personal
  FOR EACH ROW EXECUTE FUNCTION public.tocar_updated_at();

-- Qué cuenta contable recibe cada concepto de la nómina.
CREATE TABLE public.personal_cuentas (
  concepto      TEXT PRIMARY KEY,
  etiqueta      TEXT NOT NULL,
  cuenta_codigo TEXT NOT NULL REFERENCES public.cuentas(codigo),
  orden         INT  NOT NULL
);

-- Qué colaboradores (y parámetros) cambió cada reforma de personal, para poder
-- mostrarlo y deshacerlo si la reforma se anula.
CREATE TABLE public.reforma_personal (
  id             BIGSERIAL PRIMARY KEY,
  reforma_id     UUID NOT NULL REFERENCES public.reformas(id),
  colaborador_id UUID REFERENCES public.colaboradores(id),  -- NULL = cambio de parámetros
  accion         TEXT NOT NULL CHECK (accion IN ('nuevo', 'modificar', 'baja', 'parametros')),
  agencias       TEXT[] NOT NULL DEFAULT '{}',
  antes          JSONB,
  despues        JSONB
);
CREATE INDEX reforma_personal_reforma ON public.reforma_personal (reforma_id);

-- ------------------------------------------------------------
-- Permisos
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.puede_ver_personal(_agencia TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(auth.uid(), 'gerencia')
      OR public.has_role(auth.uid(), 'auditoria')
      OR (public.has_role(auth.uid(), 'jefe_agencia')
          AND _agencia = (SELECT agencia_id FROM public.profiles WHERE user_id = auth.uid()))
$$;
REVOKE ALL ON FUNCTION public.puede_ver_personal(TEXT) FROM anon;

ALTER TABLE public.parametros_personal ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.colaboradores       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_cuentas    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reforma_personal    ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.parametros_personal, public.colaboradores, public.personal_cuentas, public.reforma_personal FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON
  public.parametros_personal, public.colaboradores, public.personal_cuentas, public.reforma_personal
FROM authenticated;
GRANT SELECT ON public.parametros_personal, public.colaboradores, public.personal_cuentas, public.reforma_personal TO authenticated;

CREATE POLICY "Usuarios con rol leen parametros de personal" ON public.parametros_personal
  FOR SELECT TO authenticated USING (public.tiene_algun_rol() AND NOT public.has_role(auth.uid(), 'superadmin'));
CREATE POLICY "Usuarios con rol leen cuentas de personal" ON public.personal_cuentas
  FOR SELECT TO authenticated USING (public.tiene_algun_rol());
CREATE POLICY "Ven colaboradores quienes pueden ver sueldos" ON public.colaboradores
  FOR SELECT TO authenticated USING (public.puede_ver_personal(agencia_id));
CREATE POLICY "Ven cambios de personal quienes pueden ver sueldos" ON public.reforma_personal
  FOR SELECT TO authenticated USING (
    public.has_role(auth.uid(), 'gerencia') OR public.has_role(auth.uid(), 'auditoria')
    OR EXISTS (SELECT 1 FROM unnest(agencias) a WHERE public.puede_ver_personal(a))
  );

-- ------------------------------------------------------------
-- Cálculo por colaborador (respeta RLS: security_invoker)
-- ------------------------------------------------------------
CREATE VIEW public.v_colaboradores WITH (security_invoker = true) AS
SELECT c.id, c.anio, c.agencia_id, c.nombre, c.cargo, c.vacante, c.activo, c.orden,
       c.mes_ingreso, c.mes_salida,
       c.sueldo_base,
       c.comisiones   IS NOT NULL AS comisiones_propias,
       c.horas_extras IS NOT NULL AS horas_extras_propias,
       c.sueldo_basico IS NOT NULL AS sueldo_basico_propio,
       k.comisiones, k.horas_extras, k.base_imponible,
       k.base_imponible * p.pct_aporte_patronal AS aporte_patronal,
       k.base_imponible * p.pct_fondo_reserva   AS fondo_reserva,
       k.base_imponible / 12                    AS decimo_tercero,
       k.sueldo_basico,
       k.sueldo_basico / 12                     AS decimo_cuarto,
       k.base_imponible / p.divisor_vacaciones  AS vacaciones,
       k.base_imponible * p.pct_secap           AS secap,
       k.base_imponible * (1 + p.pct_aporte_patronal + p.pct_fondo_reserva + p.pct_secap
                             + 1.0 / 12 + 1 / p.divisor_vacaciones)
         + k.sueldo_basico / 12                 AS total_mensual,
       CASE WHEN c.activo THEN COALESCE(c.mes_salida, 12) - c.mes_ingreso + 1 ELSE 0 END AS meses,
       (k.base_imponible * (1 + p.pct_aporte_patronal + p.pct_fondo_reserva + p.pct_secap
                              + 1.0 / 12 + 1 / p.divisor_vacaciones)
         + k.sueldo_basico / 12)
       * CASE WHEN c.activo THEN COALESCE(c.mes_salida, 12) - c.mes_ingreso + 1 ELSE 0 END AS total_anual
  FROM public.colaboradores c
  JOIN public.parametros_personal p ON p.anio = c.anio
  CROSS JOIN LATERAL (SELECT COALESCE(c.comisiones, c.sueldo_base * p.pct_comision) AS com) a
  CROSS JOIN LATERAL (SELECT COALESCE(c.horas_extras, a.com * p.pct_horas_extras) AS he) b
  CROSS JOIN LATERAL (
    SELECT a.com AS comisiones, b.he AS horas_extras,
           c.sueldo_base + a.com + b.he AS base_imponible,
           COALESCE(c.sueldo_basico, p.sueldo_basico) AS sueldo_basico
  ) k;
GRANT SELECT ON public.v_colaboradores TO authenticated;

-- Costo de personal por agencia, cuenta y mes. Interna (sin filtro): la usan
-- las funciones de abajo, que sí filtran o exigen rol.
CREATE OR REPLACE FUNCTION public.personal_mensual_interno(_anio INT)
RETURNS TABLE (agencia_id TEXT, cuenta_codigo TEXT, mes INT, valor NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT v.agencia_id, pc.cuenta_codigo, m.mes, sum(x.monto)
    FROM public.v_colaboradores v
    CROSS JOIN LATERAL (VALUES
      ('sueldo', v.sueldo_base), ('comisiones', v.comisiones), ('horas_extras', v.horas_extras),
      ('aporte_patronal', v.aporte_patronal), ('fondo_reserva', v.fondo_reserva),
      ('decimo_tercero', v.decimo_tercero), ('decimo_cuarto', v.decimo_cuarto),
      ('vacaciones', v.vacaciones), ('secap', v.secap)
    ) AS x(concepto, monto)
    JOIN public.personal_cuentas pc ON pc.concepto = x.concepto
    CROSS JOIN LATERAL generate_series(v.mes_ingreso, COALESCE(v.mes_salida, 12)) AS m(mes)
   WHERE v.anio = _anio AND v.activo
   GROUP BY v.agencia_id, pc.cuenta_codigo, m.mes
$$;
REVOKE ALL ON FUNCTION public.personal_mensual_interno(INT) FROM PUBLIC, anon, authenticated;

-- Totales que puede ver cualquiera con acceso a la agencia (incluida Contabilidad).
CREATE OR REPLACE FUNCTION public.personal_por_cuenta(_anio INT)
RETURNS TABLE (agencia_id TEXT, cuenta_codigo TEXT, mes INT, valor NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT * FROM public.personal_mensual_interno(_anio) p WHERE public.puede_ver_agencia(p.agencia_id)
$$;
REVOKE ALL ON FUNCTION public.personal_por_cuenta(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personal_por_cuenta(INT) TO authenticated;

CREATE OR REPLACE FUNCTION public.personal_resumen(_anio INT)
RETURNS TABLE (agencia_id TEXT, colaboradores INT, vacantes INT, costo_mensual NUMERIC, costo_anual NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT v.agencia_id,
         count(*)::int,
         count(*) FILTER (WHERE v.vacante)::int,
         sum(v.total_mensual),
         sum(v.total_anual)
    FROM public.v_colaboradores v
   WHERE v.anio = _anio AND v.activo AND public.puede_ver_agencia(v.agencia_id)
   GROUP BY v.agencia_id
$$;
REVOKE ALL ON FUNCTION public.personal_resumen(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personal_resumen(INT) TO authenticated;

-- ------------------------------------------------------------
-- Cambio de personal = reforma con acta
--
-- _cambios: [
--   {"accion":"nuevo",      "datos":{agencia_id, nombre, cargo, sueldo_base, ...}},
--   {"accion":"modificar",  "id":"…", "datos":{campos que cambian}},
--   {"accion":"baja",       "id":"…", "desde_mes": 7},      -- deja de costar desde julio
--   {"accion":"parametros", "datos":{pct_comision, sueldo_basico, ...}}
-- ]
-- Calcula el costo de personal antes y después, y aplica la diferencia sobre
-- el presupuesto vigente de cada cuenta y mes con aplicar_reforma (mismas
-- validaciones de acta). Todo en una transacción.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.aplicar_cambio_personal(
  _anio        INT,
  _descripcion TEXT,
  _acta        JSONB,
  _cambios     JSONB
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _c        JSONB;
  _d        JSONB;
  _id       UUID;
  _antes    JSONB;
  _fila     public.colaboradores;
  _lineas   JSONB;
  _reforma  UUID;
  _registro JSONB := '[]'::jsonb;
  _desde    INT;
BEGIN
  PERFORM public.exigir_rol(ARRAY['gerencia']::app_role[]);
  IF (SELECT estado FROM public.ejercicios WHERE anio = _anio FOR UPDATE) IS DISTINCT FROM 'aprobado' THEN
    RAISE EXCEPTION 'Solo se reforma un presupuesto aprobado y abierto (%).', _anio;
  END IF;
  IF jsonb_typeof(_cambios) IS DISTINCT FROM 'array' OR jsonb_array_length(_cambios) = 0 THEN
    RAISE EXCEPTION 'No hay cambios de personal';
  END IF;

  DROP TABLE IF EXISTS pg_temp._personal_antes;
  CREATE TEMP TABLE _personal_antes ON COMMIT DROP AS SELECT * FROM public.personal_mensual_interno(_anio);

  FOR _c IN SELECT * FROM jsonb_array_elements(_cambios) LOOP
    _d := COALESCE(_c->'datos', '{}'::jsonb);
    CASE _c->>'accion'
    WHEN 'nuevo' THEN
      IF NOT EXISTS (SELECT 1 FROM public.agencias WHERE id = _d->>'agencia_id' AND activa) THEN
        RAISE EXCEPTION 'Agencia no válida para el nuevo colaborador';
      END IF;
      IF COALESCE((_d->>'sueldo_base')::numeric, 0) <= 0 THEN
        RAISE EXCEPTION 'Indica el sueldo base de %', COALESCE(_d->>'cargo', 'el nuevo colaborador');
      END IF;
      INSERT INTO public.colaboradores (anio, agencia_id, nombre, cargo, vacante, sueldo_base, comisiones,
                                        horas_extras, sueldo_basico, mes_ingreso, mes_salida, orden)
      VALUES (_anio, _d->>'agencia_id',
              COALESCE(nullif(trim(_d->>'nombre'), ''), 'POR CONTRATAR'),
              trim(COALESCE(_d->>'cargo', '')),
              COALESCE((_d->>'vacante')::boolean, nullif(trim(_d->>'nombre'), '') IS NULL),
              (_d->>'sueldo_base')::numeric, (_d->>'comisiones')::numeric, (_d->>'horas_extras')::numeric,
              (_d->>'sueldo_basico')::numeric, COALESCE((_d->>'mes_ingreso')::int, 1), (_d->>'mes_salida')::int,
              (SELECT COALESCE(max(orden), 0) + 1 FROM public.colaboradores WHERE anio = _anio))
      RETURNING * INTO _fila;
      _registro := _registro || jsonb_build_object('accion', 'nuevo', 'id', _fila.id, 'antes', NULL,
                                                   'despues', to_jsonb(_fila), 'agencias', jsonb_build_array(_fila.agencia_id));

    WHEN 'modificar', 'baja' THEN
      _id := (_c->>'id')::uuid;
      SELECT * INTO _fila FROM public.colaboradores WHERE id = _id AND anio = _anio AND activo FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'El colaborador no existe o ya no está activo';
      END IF;
      _antes := to_jsonb(_fila);

      IF _c->>'accion' = 'baja' THEN
        _desde := (_c->>'desde_mes')::int;
        IF _desde IS NULL OR _desde NOT BETWEEN 1 AND 12 THEN
          RAISE EXCEPTION 'Indica desde qué mes deja de costar %', _fila.nombre;
        END IF;
        IF _desde <= _fila.mes_ingreso THEN
          UPDATE public.colaboradores SET activo = false WHERE id = _id RETURNING * INTO _fila;
        ELSE
          UPDATE public.colaboradores SET mes_salida = LEAST(COALESCE(mes_salida, 12), _desde - 1)
           WHERE id = _id RETURNING * INTO _fila;
        END IF;
      ELSE
        IF _d ? 'agencia_id' AND NOT EXISTS (SELECT 1 FROM public.agencias WHERE id = _d->>'agencia_id' AND activa) THEN
          RAISE EXCEPTION 'Agencia no válida';
        END IF;
        UPDATE public.colaboradores SET
          agencia_id    = CASE WHEN _d ? 'agencia_id'    THEN _d->>'agencia_id' ELSE agencia_id END,
          nombre        = CASE WHEN _d ? 'nombre'        THEN trim(_d->>'nombre') ELSE nombre END,
          cargo         = CASE WHEN _d ? 'cargo'         THEN trim(_d->>'cargo') ELSE cargo END,
          vacante       = CASE WHEN _d ? 'vacante'       THEN (_d->>'vacante')::boolean ELSE vacante END,
          sueldo_base   = CASE WHEN _d ? 'sueldo_base'   THEN (_d->>'sueldo_base')::numeric ELSE sueldo_base END,
          comisiones    = CASE WHEN _d ? 'comisiones'    THEN (_d->>'comisiones')::numeric ELSE comisiones END,
          horas_extras  = CASE WHEN _d ? 'horas_extras'  THEN (_d->>'horas_extras')::numeric ELSE horas_extras END,
          sueldo_basico = CASE WHEN _d ? 'sueldo_basico' THEN (_d->>'sueldo_basico')::numeric ELSE sueldo_basico END,
          mes_ingreso   = CASE WHEN _d ? 'mes_ingreso'   THEN (_d->>'mes_ingreso')::int ELSE mes_ingreso END,
          mes_salida    = CASE WHEN _d ? 'mes_salida'    THEN (_d->>'mes_salida')::int ELSE mes_salida END
         WHERE id = _id RETURNING * INTO _fila;
      END IF;
      _registro := _registro || jsonb_build_object('accion', _c->>'accion', 'id', _id, 'antes', _antes,
                     'despues', to_jsonb(_fila),
                     'agencias', to_jsonb(ARRAY(SELECT DISTINCT unnest(ARRAY[_antes->>'agencia_id', _fila.agencia_id]))));

    WHEN 'parametros' THEN
      SELECT to_jsonb(p) INTO _antes FROM public.parametros_personal p WHERE anio = _anio FOR UPDATE;
      IF _antes IS NULL THEN
        RAISE EXCEPTION 'El año % no tiene parámetros de personal', _anio;
      END IF;
      UPDATE public.parametros_personal SET
        sueldo_basico       = COALESCE((_d->>'sueldo_basico')::numeric, sueldo_basico),
        pct_comision        = COALESCE((_d->>'pct_comision')::numeric, pct_comision),
        pct_horas_extras    = COALESCE((_d->>'pct_horas_extras')::numeric, pct_horas_extras),
        pct_aporte_patronal = COALESCE((_d->>'pct_aporte_patronal')::numeric, pct_aporte_patronal),
        pct_fondo_reserva   = COALESCE((_d->>'pct_fondo_reserva')::numeric, pct_fondo_reserva),
        pct_secap           = COALESCE((_d->>'pct_secap')::numeric, pct_secap),
        divisor_vacaciones  = COALESCE((_d->>'divisor_vacaciones')::numeric, divisor_vacaciones)
       WHERE anio = _anio;
      _registro := _registro || jsonb_build_object('accion', 'parametros', 'id', NULL, 'antes', _antes,
                     'despues', (SELECT to_jsonb(p) FROM public.parametros_personal p WHERE anio = _anio),
                     'agencias', '[]'::jsonb);
    ELSE
      RAISE EXCEPTION 'Acción de personal desconocida: %', _c->>'accion';
    END CASE;
  END LOOP;

  -- Diferencia de costo por agencia, cuenta y mes → nuevo vigente = vigente + diferencia.
  SELECT jsonb_agg(jsonb_build_object('agencia', d.agencia_id, 'codigo', d.cuenta_codigo, 'mes', d.mes,
                                      'valor', COALESCE(v.valor, 0) + d.dif))
    INTO _lineas
    FROM (
      SELECT COALESCE(n.agencia_id, a.agencia_id) AS agencia_id,
             COALESCE(n.cuenta_codigo, a.cuenta_codigo) AS cuenta_codigo,
             COALESCE(n.mes, a.mes) AS mes,
             COALESCE(n.valor, 0) - COALESCE(a.valor, 0) AS dif
        FROM public.personal_mensual_interno(_anio) n
        FULL JOIN _personal_antes a
          ON a.agencia_id = n.agencia_id AND a.cuenta_codigo = n.cuenta_codigo AND a.mes = n.mes
    ) d
    LEFT JOIN public.presupuesto_vigente v
      ON v.anio = _anio AND v.agencia_id = d.agencia_id AND v.cuenta_codigo = d.cuenta_codigo AND v.mes = d.mes
   WHERE abs(d.dif) >= 0.005;

  IF _lineas IS NULL THEN
    RAISE EXCEPTION 'Estos cambios no modifican el costo de personal. Para corregir solo nombre o cargo usa "Editar datos".';
  END IF;

  _reforma := public.aplicar_reforma(_anio, 'ajuste', _descripcion, _acta, _lineas);

  INSERT INTO public.reforma_personal (reforma_id, colaborador_id, accion, agencias, antes, despues)
  SELECT _reforma, (r->>'id')::uuid, r->>'accion',
         ARRAY(SELECT jsonb_array_elements_text(r->'agencias')), r->'antes', r->'despues'
    FROM jsonb_array_elements(_registro) r;

  RETURN _reforma;
END;
$$;
REVOKE ALL ON FUNCTION public.aplicar_cambio_personal(INT, TEXT, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aplicar_cambio_personal(INT, TEXT, JSONB, JSONB) TO authenticated;

-- Corregir nombre o cargo (no mueve dinero, no requiere acta; queda en bitácora).
CREATE OR REPLACE FUNCTION public.editar_datos_colaborador(_id UUID, _nombre TEXT, _cargo TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.exigir_rol(ARRAY['gerencia']::app_role[]);
  IF length(trim(COALESCE(_nombre, ''))) = 0 OR length(trim(COALESCE(_cargo, ''))) = 0 THEN
    RAISE EXCEPTION 'Nombre y cargo son obligatorios';
  END IF;
  UPDATE public.colaboradores SET nombre = trim(_nombre), cargo = trim(_cargo) WHERE id = _id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El colaborador no existe';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.editar_datos_colaborador(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.editar_datos_colaborador(UUID, TEXT, TEXT) TO authenticated;

-- Al anular una reforma de personal, la nómina vuelve a como estaba
-- (anular_reforma ya devolvió el presupuesto). Se recorre en orden inverso.
CREATE OR REPLACE FUNCTION public.revertir_personal_al_anular()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _r RECORD;
  _a public.colaboradores;
  _p public.parametros_personal;
BEGIN
  FOR _r IN SELECT * FROM public.reforma_personal WHERE reforma_id = NEW.id ORDER BY id DESC LOOP
    IF _r.accion = 'nuevo' THEN
      UPDATE public.colaboradores SET activo = false WHERE id = _r.colaborador_id;
    ELSIF _r.accion = 'parametros' THEN
      _p := jsonb_populate_record(NULL::public.parametros_personal, _r.antes);
      UPDATE public.parametros_personal SET
        sueldo_basico = _p.sueldo_basico, pct_comision = _p.pct_comision, pct_horas_extras = _p.pct_horas_extras,
        pct_aporte_patronal = _p.pct_aporte_patronal, pct_fondo_reserva = _p.pct_fondo_reserva,
        pct_secap = _p.pct_secap, divisor_vacaciones = _p.divisor_vacaciones
       WHERE anio = NEW.anio;
    ELSE
      _a := jsonb_populate_record(NULL::public.colaboradores, _r.antes);
      UPDATE public.colaboradores SET
        agencia_id = _a.agencia_id, vacante = _a.vacante, sueldo_base = _a.sueldo_base,
        comisiones = _a.comisiones, horas_extras = _a.horas_extras, sueldo_basico = _a.sueldo_basico,
        mes_ingreso = _a.mes_ingreso, mes_salida = _a.mes_salida, activo = _a.activo
       WHERE id = _r.colaborador_id;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
CREATE TRIGGER revertir_personal_al_anular AFTER UPDATE OF estado ON public.reformas
  FOR EACH ROW WHEN (OLD.estado = 'aplicada' AND NEW.estado = 'anulada')
  EXECUTE FUNCTION public.revertir_personal_al_anular();

-- ------------------------------------------------------------
-- Bitácora: los cambios de nómina se auditan, pero solo Gerencia y Auditoría
-- leen esas filas (el superadministrador no ve sueldos).
-- ------------------------------------------------------------
CREATE TRIGGER auditar_cambio AFTER INSERT OR UPDATE OR DELETE ON public.colaboradores
  FOR EACH ROW EXECUTE FUNCTION public.auditar_cambio();
CREATE TRIGGER auditar_cambio AFTER INSERT OR UPDATE OR DELETE ON public.parametros_personal
  FOR EACH ROW EXECUTE FUNCTION public.auditar_cambio();

DROP POLICY "Superadmin, gerencia y auditoria leen la bitacora" ON public.bitacora_auditoria;
CREATE POLICY "Superadmin, gerencia y auditoria leen la bitacora" ON public.bitacora_auditoria
  FOR SELECT TO authenticated USING (
    public.has_role(auth.uid(), 'gerencia')
    OR public.has_role(auth.uid(), 'auditoria')
    OR (public.has_role(auth.uid(), 'superadmin') AND objeto NOT IN ('colaboradores', 'parametros_personal'))
  );
