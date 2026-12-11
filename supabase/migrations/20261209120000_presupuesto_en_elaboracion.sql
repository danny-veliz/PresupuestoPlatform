-- =============================================================================
-- Presupuesto en elaboración (2026-12-09)
--
-- Gerencia todavía está definiendo el presupuesto 2027. Mientras el ejercicio
-- está en 'borrador' ("en elaboración"):
--   * Gerencia lo edita directamente, sin acta (editar_presupuesto_borrador).
--     El presupuesto inicial y el vigente se mantienen iguales.
--   * Cada cambio queda en presupuesto_ediciones: quién, cuándo, antes y después.
--   * Ya se puede cargar la ejecución (enero en adelante) y comparar.
-- Cuando Gerencia lo fija (aprobar_ejercicio), lo inicial queda congelado y
-- todo cambio posterior es una reforma con acta, como hasta ahora.
-- Si se fijó por error y aún no hay reformas, Gerencia puede reabrirlo.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.presupuesto_ediciones (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  anio               INT      NOT NULL REFERENCES public.ejercicios(anio),
  agencia_id         TEXT     NOT NULL REFERENCES public.agencias(id),
  cuenta_codigo      TEXT     NOT NULL REFERENCES public.cuentas(codigo),
  mes                SMALLINT NOT NULL CHECK (mes BETWEEN 1 AND 12),
  antes              NUMERIC(18,6) NOT NULL,
  despues            NUMERIC(18,6) NOT NULL,
  nota               TEXT,
  editado_por        UUID NOT NULL,
  editado_por_nombre TEXT,
  editado_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS presupuesto_ediciones_anio ON public.presupuesto_ediciones (anio, editado_at DESC);
COMMENT ON TABLE public.presupuesto_ediciones IS 'Cambios hechos por Gerencia mientras el presupuesto estaba en elaboración (sin acta).';

ALTER TABLE public.presupuesto_ediciones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Ven ediciones de sus agencias" ON public.presupuesto_ediciones;
CREATE POLICY "Ven ediciones de sus agencias" ON public.presupuesto_ediciones
  FOR SELECT TO authenticated USING (public.puede_ver_agencia(agencia_id));
-- Solo se escribe por la función.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.presupuesto_ediciones FROM authenticated, anon;

ALTER TABLE public.ejercicios ADD COLUMN IF NOT EXISTS aprobado_por_nombre TEXT;
ALTER TABLE public.ejercicios ADD COLUMN IF NOT EXISTS motivo_reapertura TEXT;

-- ------------------------------------------------------------
-- Editar el presupuesto en elaboración
-- _lineas: [{agencia, codigo, mes, valor}]  valor = nuevo presupuesto del mes
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.editar_presupuesto_borrador(_anio INT, _nota TEXT, _lineas JSONB)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _l       RECORD;
  _antes   NUMERIC;
  _cambios INT := 0;
BEGIN
  PERFORM public.exigir_rol(ARRAY['gerencia']::app_role[]);
  IF (SELECT estado FROM public.ejercicios WHERE anio = _anio FOR UPDATE) IS DISTINCT FROM 'borrador' THEN
    RAISE EXCEPTION 'El presupuesto % ya está fijado: los cambios se hacen con una reforma y su acta.', _anio;
  END IF;
  IF jsonb_typeof(_lineas) IS DISTINCT FROM 'array' OR jsonb_array_length(_lineas) = 0 THEN
    RAISE EXCEPTION 'No hay cambios';
  END IF;

  FOR _l IN
    SELECT x.agencia, x.codigo, x.mes, x.valor
      FROM jsonb_to_recordset(_lineas) AS x(agencia TEXT, codigo TEXT, mes INT, valor NUMERIC)
  LOOP
    IF _l.mes IS NULL OR _l.mes NOT BETWEEN 1 AND 12 THEN
      RAISE EXCEPTION 'Mes inválido en la línea de %', _l.codigo;
    END IF;
    IF _l.valor IS NULL THEN
      RAISE EXCEPTION 'Falta el valor de % en el mes %', _l.codigo, _l.mes;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.agencias WHERE id = _l.agencia AND activa) THEN
      RAISE EXCEPTION 'Agencia no válida: %', _l.agencia;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.cuentas WHERE codigo = _l.codigo AND NOT es_grupo AND activa) THEN
      RAISE EXCEPTION 'La cuenta % no existe en el catálogo o es de grupo', _l.codigo;
    END IF;

    -- Una cuenta que la agencia no usaba arranca en cero.
    INSERT INTO public.presupuesto_inicial (anio, agencia_id, cuenta_codigo, mes, valor)
    SELECT _anio, _l.agencia, _l.codigo, m, 0 FROM generate_series(1, 12) m ON CONFLICT DO NOTHING;
    INSERT INTO public.presupuesto_vigente (anio, agencia_id, cuenta_codigo, mes, valor)
    SELECT _anio, _l.agencia, _l.codigo, m, 0 FROM generate_series(1, 12) m ON CONFLICT DO NOTHING;

    SELECT valor INTO _antes FROM public.presupuesto_vigente
     WHERE anio = _anio AND agencia_id = _l.agencia AND cuenta_codigo = _l.codigo AND mes = _l.mes
       FOR UPDATE;
    CONTINUE WHEN abs(_l.valor - _antes) < 0.005;

    UPDATE public.presupuesto_inicial SET valor = _l.valor
     WHERE anio = _anio AND agencia_id = _l.agencia AND cuenta_codigo = _l.codigo AND mes = _l.mes;
    UPDATE public.presupuesto_vigente SET valor = _l.valor, updated_at = now()
     WHERE anio = _anio AND agencia_id = _l.agencia AND cuenta_codigo = _l.codigo AND mes = _l.mes;
    INSERT INTO public.presupuesto_ediciones (anio, agencia_id, cuenta_codigo, mes, antes, despues, nota, editado_por, editado_por_nombre)
    VALUES (_anio, _l.agencia, _l.codigo, _l.mes, _antes, _l.valor, nullif(trim(COALESCE(_nota, '')), ''),
            auth.uid(), public.nombre_usuario_actual());
    _cambios := _cambios + 1;
  END LOOP;

  IF _cambios = 0 THEN
    RAISE EXCEPTION 'No cambia ningún valor';
  END IF;
  RETURN _cambios;
END;
$$;
REVOKE ALL ON FUNCTION public.editar_presupuesto_borrador(INT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.editar_presupuesto_borrador(INT, TEXT, JSONB) TO authenticated;

-- ------------------------------------------------------------
-- Reabrir (volver a elaboración) un presupuesto fijado por error.
-- Solo si todavía no tiene reformas: después, lo inicial es la base de las actas.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reabrir_ejercicio(_anio INT, _motivo TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.exigir_rol(ARRAY['gerencia']::app_role[]);
  IF (SELECT estado FROM public.ejercicios WHERE anio = _anio FOR UPDATE) IS DISTINCT FROM 'aprobado' THEN
    RAISE EXCEPTION 'El presupuesto % no está fijado', _anio;
  END IF;
  IF EXISTS (SELECT 1 FROM public.reformas WHERE anio = _anio) THEN
    RAISE EXCEPTION 'El presupuesto % ya tiene reformas con acta: no se puede volver a elaboración.', _anio;
  END IF;
  IF length(trim(COALESCE(_motivo, ''))) < 10 THEN
    RAISE EXCEPTION 'Explica por qué se reabre (al menos 10 caracteres)';
  END IF;
  -- La tabla ejercicios se audita: el cambio de estado queda en la bitácora con el motivo.
  UPDATE public.ejercicios SET estado = 'borrador', aprobado_at = NULL, aprobado_por_nombre = NULL,
         motivo_reapertura = trim(_motivo)
   WHERE anio = _anio;
END;
$$;
REVOKE ALL ON FUNCTION public.reabrir_ejercicio(INT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reabrir_ejercicio(INT, TEXT) TO authenticated;

-- Fijar: además de copiar a vigente (aprobar_ejercicio), guardar quién lo fijó.
CREATE OR REPLACE FUNCTION public.fijar_presupuesto(_anio INT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.exigir_rol(ARRAY['gerencia']::app_role[]);
  PERFORM public.aprobar_ejercicio(_anio);
  UPDATE public.ejercicios SET aprobado_por_nombre = public.nombre_usuario_actual() WHERE anio = _anio;
END;
$$;
REVOKE ALL ON FUNCTION public.fijar_presupuesto(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fijar_presupuesto(INT) TO authenticated;

-- ------------------------------------------------------------
-- Ejecución y personal también mientras está en elaboración
-- (mismas funciones; cambia solo la condición del estado)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.registrar_ejecucion(
  _anio            INT,
  _mes             INT,
  _agencia         TEXT,
  _tipo_valor      tipo_valor_ejecucion,
  _archivo_nombre  TEXT,
  _archivo_path    TEXT,
  _signo_invertido BOOLEAN,
  _resumen         JSONB,
  _valores         JSONB,
  _reemplazar      BOOLEAN DEFAULT false
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _id      UUID := gen_random_uuid();
  _previa  UUID;
  _faltan  INT;
BEGIN
  PERFORM public.exigir_carga_de_agencia(_agencia);

  -- Se compara también mientras el presupuesto está en elaboración.
  IF COALESCE((SELECT estado::text FROM public.ejercicios WHERE anio = _anio), 'cerrado') NOT IN ('borrador', 'aprobado') THEN
    RAISE EXCEPTION 'El ejercicio % no está abierto para registrar ejecución', _anio;
  END IF;
  IF _mes IS NULL OR _mes NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'Mes inválido';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.agencias WHERE id = _agencia AND activa) THEN
    RAISE EXCEPTION 'Agencia no válida: %', _agencia;
  END IF;
  IF jsonb_typeof(_valores) IS DISTINCT FROM 'array' OR jsonb_array_length(_valores) = 0 THEN
    RAISE EXCEPTION 'El reporte no trae valores';
  END IF;

  -- Un mes por agencia a la vez.
  PERFORM pg_advisory_xact_lock(hashtext('ejecucion:' || _anio || ':' || _agencia));

  SELECT id INTO _previa FROM public.ejecucion_cargas WHERE anio = _anio AND mes = _mes AND agencia_id = _agencia;
  IF _previa IS NOT NULL THEN
    IF NOT _reemplazar THEN
      RAISE EXCEPTION 'Ese mes ya tiene un reporte cargado para la agencia. Confirma si quieres reemplazarlo.';
    END IF;
    PERFORM public.exigir_carga_de_agencia(_agencia, _previa);
    PERFORM public.validar_sin_acumulados_posteriores(_anio, _mes, _agencia);
    DELETE FROM public.ejecucion_cargas WHERE id = _previa;
  END IF;

  IF _tipo_valor = 'acumulado' THEN
    SELECT count(*) INTO _faltan FROM generate_series(1, _mes - 1) m
     WHERE NOT EXISTS (SELECT 1 FROM public.ejecucion_cargas c WHERE c.anio = _anio AND c.agencia_id = _agencia AND c.mes = m);
    IF _faltan > 0 THEN
      RAISE EXCEPTION 'Para un reporte acumulado deben estar cargados todos los meses anteriores (faltan %)', _faltan;
    END IF;
  END IF;

  INSERT INTO public.ejecucion_cargas (id, anio, mes, agencia_id, tipo_valor, archivo_nombre, archivo_path,
                                       signo_invertido, resumen, cargado_por, cargado_por_nombre)
  VALUES (_id, _anio, _mes, _agencia, _tipo_valor, COALESCE(nullif(trim(_archivo_nombre), ''), 'reporte'),
          nullif(trim(_archivo_path), ''), COALESCE(_signo_invertido, false), COALESCE(_resumen, '{}'::jsonb),
          auth.uid(), public.nombre_usuario_actual());

  INSERT INTO public.ejecucion_valores (carga_id, cuenta_codigo, cuenta_nombre, valor, movimiento)
  SELECT _id, x.codigo, nullif(trim(x.nombre), ''), x.valor,
         CASE WHEN _tipo_valor = 'acumulado' THEN
           x.valor - COALESCE((
             SELECT sum(v.movimiento) FROM public.ejecucion_valores v
               JOIN public.ejecucion_cargas c ON c.id = v.carga_id
              WHERE c.anio = _anio AND c.agencia_id = _agencia AND c.mes < _mes AND v.cuenta_codigo = x.codigo), 0)
         ELSE x.valor END
    FROM jsonb_to_recordset(_valores) AS x(codigo TEXT, nombre TEXT, valor NUMERIC)
   WHERE x.valor IS NOT NULL;

  -- Cuentas que tenían movimiento antes y en el acumulado ya no aparecen:
  -- su movimiento del mes es la reversa de lo acumulado.
  IF _tipo_valor = 'acumulado' THEN
    INSERT INTO public.ejecucion_valores (carga_id, cuenta_codigo, cuenta_nombre, valor, movimiento)
    SELECT _id, v.cuenta_codigo, max(v.cuenta_nombre), 0, -sum(v.movimiento)
      FROM public.ejecucion_valores v JOIN public.ejecucion_cargas c ON c.id = v.carga_id
     WHERE c.anio = _anio AND c.agencia_id = _agencia AND c.mes < _mes
       AND NOT EXISTS (SELECT 1 FROM public.ejecucion_valores n WHERE n.carga_id = _id AND n.cuenta_codigo = v.cuenta_codigo)
     GROUP BY v.cuenta_codigo
    HAVING abs(sum(v.movimiento)) >= 0.005;
  END IF;

  RETURN _id;
END;
$$;

CREATE OR REPLACE FUNCTION public.eliminar_ejecucion(_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _c RECORD;
BEGIN
  PERFORM public.exigir_rol(ARRAY['contabilidad', 'gerencia', 'jefe_agencia']::app_role[]);
  SELECT * INTO _c FROM public.ejecucion_cargas WHERE id = _id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La carga no existe';
  END IF;
  PERFORM public.exigir_carga_de_agencia(_c.agencia_id, _c.id);
  IF (SELECT estado FROM public.ejercicios WHERE anio = _c.anio) NOT IN ('borrador', 'aprobado') THEN
    RAISE EXCEPTION 'El ejercicio % está cerrado', _c.anio;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('ejecucion:' || _c.anio || ':' || _c.agencia_id));
  PERFORM public.validar_sin_acumulados_posteriores(_c.anio, _c.mes, _c.agencia_id);
  DELETE FROM public.ejecucion_cargas WHERE id = _id;
END;
$$;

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
  _estado   TEXT;
BEGIN
  PERFORM public.exigir_rol(ARRAY['gerencia']::app_role[]);
  SELECT estado::text INTO _estado FROM public.ejercicios WHERE anio = _anio FOR UPDATE;
  IF _estado IS NULL OR _estado NOT IN ('borrador', 'aprobado') THEN
    RAISE EXCEPTION 'El ejercicio % no admite cambios.', _anio;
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

  -- En elaboración: se edita directo, sin acta (queda en el historial de ediciones
  -- y los cambios de colaboradores en la bitácora). Fijado: reforma con acta.
  IF _estado = 'borrador' THEN
    PERFORM public.editar_presupuesto_borrador(_anio, _descripcion, _lineas);
    RETURN NULL;
  END IF;
  _reforma := public.aplicar_reforma(_anio, 'ajuste', _descripcion, _acta, _lineas);

  INSERT INTO public.reforma_personal (reforma_id, colaborador_id, accion, agencias, antes, despues)
  SELECT _reforma, (r->>'id')::uuid, r->>'accion',
         ARRAY(SELECT jsonb_array_elements_text(r->'agencias')), r->'antes', r->'despues'
    FROM jsonb_array_elements(_registro) r;

  RETURN _reforma;
END;
$$;

-- ------------------------------------------------------------
-- 2027 vuelve a elaboración: Gerencia aún no lo fija.
-- (La carga inicial lo dejaba aprobado.) Solo si no hay reformas.
-- ------------------------------------------------------------
UPDATE public.ejercicios
   SET estado = 'borrador', aprobado_at = NULL,
       descripcion = 'Presupuesto 2027 en elaboración (Gerencia)'
 WHERE anio = 2027 AND estado = 'aprobado'
   AND NOT EXISTS (SELECT 1 FROM public.reformas WHERE anio = 2027);
