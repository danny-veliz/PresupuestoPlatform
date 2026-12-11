-- ============================================================
-- FUNCIONES DE NEGOCIO
--
-- Toda escritura sobre el presupuesto y la ejecución pasa por acá. Cada
-- función valida rol y reglas en la base, dentro de una transacción: si algo
-- falla no queda nada a medias, y no importa qué mande el cliente.
--
--   aprobar_ejercicio(anio)            borrador → aprobado; copia inicial a vigente
--   aplicar_reforma(...)               cambia el vigente con acta obligatoria
--   anular_reforma(id, motivo)         revierte la última reforma aplicada
--   registrar_ejecucion(...)           guarda el reporte contable de un mes
--   eliminar_ejecucion(id)             quita una carga (para volver a cargarla)
-- ============================================================

CREATE OR REPLACE FUNCTION public.exigir_rol(_roles app_role[])
RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Se requiere una sesión' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(_roles) r WHERE public.has_role(auth.uid(), r)) THEN
    RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.exigir_rol(app_role[]) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- Aprobar un ejercicio cargado en borrador
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.aprobar_ejercicio(_anio INT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Sin sesión (carga inicial por migración) se permite; desde la app, solo Gerencia.
  IF auth.uid() IS NOT NULL THEN
    PERFORM public.exigir_rol(ARRAY['gerencia']::app_role[]);
  END IF;
  IF (SELECT estado FROM public.ejercicios WHERE anio = _anio FOR UPDATE) IS DISTINCT FROM 'borrador' THEN
    RAISE EXCEPTION 'El ejercicio % no existe o ya fue aprobado', _anio;
  END IF;

  DELETE FROM public.presupuesto_vigente WHERE anio = _anio;
  INSERT INTO public.presupuesto_vigente (anio, agencia_id, cuenta_codigo, mes, valor)
  SELECT anio, agencia_id, cuenta_codigo, mes, valor FROM public.presupuesto_inicial WHERE anio = _anio;

  UPDATE public.ejercicios SET estado = 'aprobado', aprobado_at = now() WHERE anio = _anio;
END;
$$;
REVOKE ALL ON FUNCTION public.aprobar_ejercicio(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aprobar_ejercicio(INT) TO authenticated;

-- ------------------------------------------------------------
-- Aplicar una reforma
--
-- _acta:   {organo, numero, fecha, motivo, archivo_path, archivo_nombre}
-- _lineas: [{agencia, codigo, mes, valor}]  valor = nuevo presupuesto del mes
--
-- El valor "antes" lo toma la base del vigente, nunca del cliente. En un
-- traspaso la suma de los cambios tiene que dar cero.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.aplicar_reforma(
  _anio        INT,
  _tipo        tipo_reforma,
  _descripcion TEXT,
  _acta        JSONB,
  _lineas      JSONB
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _id       UUID := gen_random_uuid();
  _numero   INT;
  _neto     NUMERIC := 0;
  _cambios  INT := 0;
  _l        RECORD;
  _antes    NUMERIC;
  _path     TEXT := nullif(trim(_acta->>'archivo_path'), '');
BEGIN
  PERFORM public.exigir_rol(ARRAY['gerencia']::app_role[]);

  IF (SELECT estado FROM public.ejercicios WHERE anio = _anio FOR UPDATE) IS DISTINCT FROM 'aprobado' THEN
    RAISE EXCEPTION 'Solo se reforma un presupuesto aprobado y abierto (%).', _anio;
  END IF;
  IF length(trim(COALESCE(_descripcion, ''))) = 0 THEN
    RAISE EXCEPTION 'Falta la descripción de la reforma';
  END IF;

  -- El acta es obligatoria y su archivo tiene que estar subido.
  IF length(trim(COALESCE(_acta->>'numero', ''))) = 0 THEN
    RAISE EXCEPTION 'Falta el número del acta';
  END IF;
  IF nullif(_acta->>'fecha', '') IS NULL THEN
    RAISE EXCEPTION 'Falta la fecha del acta';
  END IF;
  IF (_acta->>'fecha')::date > current_date THEN
    RAISE EXCEPTION 'La fecha del acta no puede ser futura';
  END IF;
  IF length(trim(COALESCE(_acta->>'motivo', ''))) < 10 THEN
    RAISE EXCEPTION 'Explica el motivo de la reforma (al menos 10 caracteres)';
  END IF;
  IF _path IS NULL OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'actas' AND name = _path) THEN
    RAISE EXCEPTION 'Adjunta el acta firmada antes de aplicar la reforma';
  END IF;
  IF EXISTS (SELECT 1 FROM public.reformas WHERE acta_archivo_path = _path) THEN
    RAISE EXCEPTION 'Ese archivo de acta ya respalda otra reforma';
  END IF;

  IF jsonb_typeof(_lineas) IS DISTINCT FROM 'array' OR jsonb_array_length(_lineas) = 0 THEN
    RAISE EXCEPTION 'La reforma no tiene cambios';
  END IF;

  SELECT COALESCE(max(numero), 0) + 1 INTO _numero FROM public.reformas WHERE anio = _anio;

  INSERT INTO public.reformas (id, anio, numero, tipo, descripcion, acta_organo, acta_numero, acta_fecha, motivo,
                               acta_archivo_path, acta_archivo_nombre, creado_por, creado_por_nombre)
  VALUES (_id, _anio, _numero, _tipo, trim(_descripcion),
          COALESCE(nullif(trim(_acta->>'organo'), ''), 'Asamblea General'),
          trim(_acta->>'numero'), (_acta->>'fecha')::date, trim(_acta->>'motivo'),
          _path, COALESCE(nullif(trim(_acta->>'archivo_nombre'), ''), _path),
          auth.uid(), public.nombre_usuario_actual());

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
    INSERT INTO public.presupuesto_vigente (anio, agencia_id, cuenta_codigo, mes, valor)
    SELECT _anio, _l.agencia, _l.codigo, m, 0 FROM generate_series(1, 12) m
    ON CONFLICT DO NOTHING;

    SELECT valor INTO _antes FROM public.presupuesto_vigente
     WHERE anio = _anio AND agencia_id = _l.agencia AND cuenta_codigo = _l.codigo AND mes = _l.mes
       FOR UPDATE;

    -- Diferencias por debajo de medio centavo no son cambios (evita arrastrar redondeos).
    CONTINUE WHEN abs(_l.valor - _antes) < 0.005;

    INSERT INTO public.reforma_lineas (reforma_id, agencia_id, cuenta_codigo, mes, antes, despues)
    VALUES (_id, _l.agencia, _l.codigo, _l.mes, _antes, _l.valor);

    UPDATE public.presupuesto_vigente SET valor = _l.valor, updated_at = now()
     WHERE anio = _anio AND agencia_id = _l.agencia AND cuenta_codigo = _l.codigo AND mes = _l.mes;

    _neto := _neto + (_l.valor - _antes);
    _cambios := _cambios + 1;
  END LOOP;

  IF _cambios = 0 THEN
    RAISE EXCEPTION 'La reforma no cambia ningún valor';
  END IF;
  IF _tipo = 'traspaso' AND abs(_neto) >= 0.01 THEN
    RAISE EXCEPTION 'En un traspaso lo que se quita y lo que se pone debe ser igual (diferencia: %)', round(_neto, 2);
  END IF;

  RETURN _id;
END;
$$;
REVOKE ALL ON FUNCTION public.aplicar_reforma(INT, tipo_reforma, TEXT, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aplicar_reforma(INT, tipo_reforma, TEXT, JSONB, JSONB) TO authenticated;

-- ------------------------------------------------------------
-- Anular una reforma
--
-- Solo la última aplicada del ejercicio: así lo que se restaura es
-- exactamente lo que había, sin pisar reformas posteriores. Además se
-- verifica que el vigente siga en el valor que dejó la reforma.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.anular_reforma(_id UUID, _motivo TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _r RECORD;
BEGIN
  PERFORM public.exigir_rol(ARRAY['gerencia']::app_role[]);

  SELECT * INTO _r FROM public.reformas WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La reforma no existe';
  END IF;
  IF _r.estado <> 'aplicada' THEN
    RAISE EXCEPTION 'La reforma ya está anulada';
  END IF;
  IF (SELECT estado FROM public.ejercicios WHERE anio = _r.anio) <> 'aprobado' THEN
    RAISE EXCEPTION 'El ejercicio % está cerrado', _r.anio;
  END IF;
  IF length(trim(COALESCE(_motivo, ''))) < 10 THEN
    RAISE EXCEPTION 'Explica por qué se anula (al menos 10 caracteres)';
  END IF;
  IF EXISTS (SELECT 1 FROM public.reformas WHERE anio = _r.anio AND estado = 'aplicada' AND numero > _r.numero) THEN
    RAISE EXCEPTION 'Solo se puede anular la última reforma aplicada. Anula primero las posteriores.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.reforma_lineas l
      JOIN public.presupuesto_vigente v
        ON v.anio = _r.anio AND v.agencia_id = l.agencia_id AND v.cuenta_codigo = l.cuenta_codigo AND v.mes = l.mes
     WHERE l.reforma_id = _id AND abs(v.valor - l.despues) >= 0.005
  ) THEN
    RAISE EXCEPTION 'El presupuesto vigente ya no coincide con lo que dejó esta reforma; no se puede anular automáticamente';
  END IF;

  UPDATE public.presupuesto_vigente v SET valor = l.antes, updated_at = now()
    FROM public.reforma_lineas l
   WHERE l.reforma_id = _id
     AND v.anio = _r.anio AND v.agencia_id = l.agencia_id AND v.cuenta_codigo = l.cuenta_codigo AND v.mes = l.mes;

  UPDATE public.reformas
     SET estado = 'anulada', anulado_por = auth.uid(), anulado_por_nombre = public.nombre_usuario_actual(),
         anulado_at = now(), motivo_anulacion = trim(_motivo)
   WHERE id = _id;
END;
$$;
REVOKE ALL ON FUNCTION public.anular_reforma(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.anular_reforma(UUID, TEXT) TO authenticated;

-- ------------------------------------------------------------
-- Quién puede cargar el reporte contable de una agencia:
--   Contabilidad y Gerencia: cualquier agencia.
--   Jefe de agencia: solo la suya (es quien hace el "balance" del mes), y no
--   puede reemplazar ni quitar lo que cargó otra persona.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.exigir_carga_de_agencia(_agencia TEXT, _carga_previa UUID DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _quien TEXT;
BEGIN
  PERFORM public.exigir_rol(ARRAY['contabilidad', 'gerencia', 'jefe_agencia']::app_role[]);
  IF public.has_role(auth.uid(), 'contabilidad') OR public.has_role(auth.uid(), 'gerencia') THEN
    RETURN;
  END IF;
  IF _agencia IS DISTINCT FROM (SELECT agencia_id FROM public.profiles WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Solo puedes cargar el reporte de tu agencia' USING ERRCODE = '42501';
  END IF;
  IF _carga_previa IS NOT NULL THEN
    SELECT COALESCE(cargado_por_nombre, 'otra persona') INTO _quien FROM public.ejecucion_cargas
     WHERE id = _carga_previa AND cargado_por IS DISTINCT FROM auth.uid();
    IF FOUND THEN
      RAISE EXCEPTION 'Ese mes lo cargó %. Pide a Contabilidad o Gerencia que lo reemplace.', _quien USING ERRCODE = '42501';
    END IF;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.exigir_carga_de_agencia(TEXT, UUID) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- Registrar la ejecución de un mes (reporte contable)
--
-- _valores: [{codigo, nombre, valor}] — ya consolidados por la aplicación
-- (subcuentas sumadas en su cuenta, grupos descartados, signo corregido).
-- Si el reporte es acumulado, el movimiento del mes es lo acumulado menos
-- lo registrado en los meses anteriores; por eso un acumulado exige que los
-- meses anteriores estén cargados.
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

  IF (SELECT estado FROM public.ejercicios WHERE anio = _anio) IS DISTINCT FROM 'aprobado' THEN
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
REVOKE ALL ON FUNCTION public.registrar_ejecucion(INT, INT, TEXT, tipo_valor_ejecucion, TEXT, TEXT, BOOLEAN, JSONB, JSONB, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_ejecucion(INT, INT, TEXT, tipo_valor_ejecucion, TEXT, TEXT, BOOLEAN, JSONB, JSONB, BOOLEAN) TO authenticated;

-- Un acumulado posterior se calculó restando este mes: si este cambia, el
-- posterior quedaría mal. Se exige quitar primero los posteriores.
CREATE OR REPLACE FUNCTION public.validar_sin_acumulados_posteriores(_anio INT, _mes INT, _agencia TEXT)
RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _m INT;
BEGIN
  SELECT min(mes) INTO _m FROM public.ejecucion_cargas
   WHERE anio = _anio AND agencia_id = _agencia AND mes > _mes AND tipo_valor = 'acumulado';
  IF _m IS NOT NULL THEN
    RAISE EXCEPTION 'El mes % tiene un reporte acumulado que depende de este. Elimina primero los meses posteriores.', _m;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.validar_sin_acumulados_posteriores(INT, INT, TEXT) FROM PUBLIC, anon, authenticated;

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
  IF (SELECT estado FROM public.ejercicios WHERE anio = _c.anio) <> 'aprobado' THEN
    RAISE EXCEPTION 'El ejercicio % está cerrado', _c.anio;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('ejecucion:' || _c.anio || ':' || _c.agencia_id));
  PERFORM public.validar_sin_acumulados_posteriores(_c.anio, _c.mes, _c.agencia_id);
  DELETE FROM public.ejecucion_cargas WHERE id = _id;
END;
$$;
REVOKE ALL ON FUNCTION public.eliminar_ejecucion(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.eliminar_ejecucion(UUID) TO authenticated;

-- Funciones de permisos: las usan las políticas; no hace falta exponerlas
-- más allá de authenticated.
REVOKE ALL ON FUNCTION public.has_role(UUID, app_role) FROM anon;
REVOKE ALL ON FUNCTION public.tiene_algun_rol() FROM anon;
REVOKE ALL ON FUNCTION public.ve_todas_las_agencias() FROM anon;
REVOKE ALL ON FUNCTION public.puede_ver_agencia(TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.nombre_usuario_actual() FROM anon;
