-- ============================================================
--  Checadas del horario con QR del checador · 11-dic-2026 · 1217
-- ============================================================
--  Bajo el reloj checador de la empresa (al que gerencia no tiene acceso) va
--  un QR impreso. Cada quien checa en el reloj, escanea el QR y registra
--  aquí lo mismo: así gerencia ve a diario lo que el reloj sí sabe.
--
--  Se checan seis momentos, los mismos del reloj:
--    entrada · sale_comida · regresa_comida · salida   (tabla checadas)
--    Ley Silla 1 y 2, salida y regreso, los asesores    (ley_silla_marcas, la de siempre)
--
--  Regla de gerencia (11-dic-2026): «las checadas no se corrigen, son a la
--  hora que las registran y listo». Por eso:
--    · la hora la pone el servidor (now()), nunca el teléfono;
--    · el número sale de la SESIÓN del PIN (sesion_empno_): nadie checa por otro;
--    · `checadas` solo acepta INSERT: un disparador rechaza UPDATE, DELETE y
--      TRUNCATE para todos, también desde el editor de SQL. Sin captura de
--      gerencia ni bitácora: lo que falta, falta.
--
--  El QR: un código al azar por tienda. Aquí solo se guarda su huella
--  (sha256); el código se enseña UNA vez, al generarlo, para imprimirlo.
--  Generar uno nuevo retira el anterior en ese momento. Quien intente checar
--  con uno retirado (una foto vieja) queda en `checadas_rechazos` y gerencia
--  lo ve en su panel. Límite que se acepta: un QR impreso se puede
--  fotografiar; contra eso, cambiarlo seguido.
--
--  Orden de las checadas (todo es de HOY, hora de México):
--    entrada         → si no hay entrada hoy
--    sale_comida     → con entrada, sin salida, sin haber salido a comer
--    regresa_comida  → con sale_comida, sin regreso, sin salida
--    salida          → con entrada, sin salida (aunque la comida quede abierta:
--                      si no, un olvido dejaría a alguien sin poder salir)
--
--  Se puede pegar más de una vez. Necesita ya pegados supabase_pin_diario.sql
--  (sesion_empno_, es_gerencia_, hash_token_), supabase_ley_silla.sql y
--  supabase_sesion_resto.sql (ley_silla_marcar con el número de la sesión).
--  PASO 2 (después de publicar la pantalla): supabase_checadas_paso2.sql.
-- ============================================================


-- ── 1 · El QR del checador ──────────────────────────────────
CREATE TABLE IF NOT EXISTS public.checador_qr (
  store_id    text        NOT NULL REFERENCES public.tiendas(store_id),
  version     int         NOT NULL,
  codigo_hash text        NOT NULL UNIQUE,
  creado      timestamptz NOT NULL DEFAULT now(),
  creado_por  text,
  retirado    timestamptz,
  PRIMARY KEY (store_id, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS checador_qr_uno_vigente ON public.checador_qr (store_id) WHERE retirado IS NULL;
ALTER TABLE public.checador_qr ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.checador_qr FROM anon, authenticated;

-- Versión del QR VIGENTE que corresponde a ese código, o NULL.
CREATE OR REPLACE FUNCTION public.checador_qr_vigente_(p_store text, p_codigo text)
RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
  SELECT q.version FROM public.checador_qr q
   WHERE q.store_id = p_store AND q.retirado IS NULL
     AND length(coalesce(p_codigo, '')) >= 20
     AND q.codigo_hash = public.hash_token_(p_codigo);
$$;
-- Versión de un QR RETIRADO que corresponde a ese código, o NULL.
CREATE OR REPLACE FUNCTION public.checador_qr_retirado_(p_store text, p_codigo text)
RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
  SELECT q.version FROM public.checador_qr q
   WHERE q.store_id = p_store AND q.retirado IS NOT NULL
     AND length(coalesce(p_codigo, '')) >= 20
     AND q.codigo_hash = public.hash_token_(p_codigo);
$$;
REVOKE ALL ON FUNCTION public.checador_qr_vigente_(text, text)  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.checador_qr_retirado_(text, text) FROM PUBLIC, anon, authenticated;


-- ── 2 · Las checadas ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.checadas (
  store_id   text        NOT NULL REFERENCES public.tiendas(store_id),
  fecha      date        NOT NULL,
  empno      text        NOT NULL,
  tipo       text        NOT NULL CHECK (tipo IN ('entrada', 'sale_comida', 'regresa_comida', 'salida')),
  hora       timestamptz NOT NULL DEFAULT now(),
  qr_version int         NOT NULL,
  PRIMARY KEY (store_id, fecha, empno, tipo)
);
ALTER TABLE public.checadas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.checadas FROM anon, authenticated;

-- Intentos con un QR retirado (posible foto vieja). Solo se agregan.
CREATE TABLE IF NOT EXISTS public.checadas_rechazos (
  id         bigserial   PRIMARY KEY,
  store_id   text        NOT NULL REFERENCES public.tiendas(store_id),
  fecha      date        NOT NULL,
  empno      text        NOT NULL,
  que        text        NOT NULL,
  hora       timestamptz NOT NULL DEFAULT now(),
  qr_version int         NOT NULL
);
ALTER TABLE public.checadas_rechazos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.checadas_rechazos FROM anon, authenticated;


-- ── 3 · Nadie corrige ni borra ──────────────────────────────
CREATE OR REPLACE FUNCTION public.checadas_inmutables_()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $fn$
BEGIN
  RAISE EXCEPTION 'Las checadas no se corrigen ni se borran (regla del 11-dic-2026).';
END $fn$;

DROP TRIGGER IF EXISTS checadas_inmutables ON public.checadas;
CREATE TRIGGER checadas_inmutables
  BEFORE UPDATE OR DELETE ON public.checadas
  FOR EACH ROW EXECUTE FUNCTION public.checadas_inmutables_();
DROP TRIGGER IF EXISTS checadas_sin_truncate ON public.checadas;
CREATE TRIGGER checadas_sin_truncate
  BEFORE TRUNCATE ON public.checadas
  FOR EACH STATEMENT EXECUTE FUNCTION public.checadas_inmutables_();
DROP TRIGGER IF EXISTS rechazos_inmutables ON public.checadas_rechazos;
CREATE TRIGGER rechazos_inmutables
  BEFORE UPDATE OR DELETE ON public.checadas_rechazos
  FOR EACH ROW EXECUTE FUNCTION public.checadas_inmutables_();


-- ── 4 · ¿El QR que escaneé sirve? (para avisar antes de pintar botones) ──
CREATE OR REPLACE FUNCTION public.checador_qr_valido(p_store text, p_token text, p_codigo text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $fn$
BEGIN
  IF public.sesion_empno_(p_store, p_token) IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_sesion');
  END IF;
  RETURN jsonb_build_object('ok', true,
    'vigente', public.checador_qr_vigente_(p_store, p_codigo) IS NOT NULL,
    'retirado', public.checador_qr_retirado_(p_store, p_codigo) IS NOT NULL);
END $fn$;
REVOKE ALL ON FUNCTION public.checador_qr_valido(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checador_qr_valido(text, text, text) TO anon, authenticated;

-- Sin QR vigente: anota el intento si el código es de uno retirado y dice por qué.
CREATE OR REPLACE FUNCTION public.checador_qr_rechazo_(p_store text, p_emp text, p_codigo text, p_que text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE v_ret int := public.checador_qr_retirado_(p_store, p_codigo);
BEGIN
  IF v_ret IS NOT NULL THEN
    INSERT INTO public.checadas_rechazos (store_id, fecha, empno, que, hora, qr_version)
    VALUES (p_store, (now() AT TIME ZONE 'America/Mexico_City')::date, p_emp, p_que, now(), v_ret);
    RETURN jsonb_build_object('ok', false, 'error', 'qr_retirado');
  END IF;
  RETURN jsonb_build_object('ok', false, 'error', 'qr_invalido');
END $fn$;
REVOKE ALL ON FUNCTION public.checador_qr_rechazo_(text, text, text, text) FROM PUBLIC, anon, authenticated;


-- ── 5 · Checar ──────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.checada_marcar(text, text, text);   -- la primera versión (sin QR), nunca publicada
CREATE OR REPLACE FUNCTION public.checada_marcar(p_store text, p_token text, p_tipo text, p_codigo text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_emp text := public.sesion_empno_(p_store, p_token);
  v_ver int;
  v_hay text[];
  v_hora timestamptz;
BEGIN
  IF v_emp IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_sesion');
  END IF;
  IF coalesce(p_tipo, '') NOT IN ('entrada', 'sale_comida', 'regresa_comida', 'salida') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'tipo_invalido');
  END IF;
  v_ver := public.checador_qr_vigente_(p_store, p_codigo);
  IF v_ver IS NULL THEN
    RETURN public.checador_qr_rechazo_(p_store, v_emp, p_codigo, p_tipo);
  END IF;

  -- Dos toques casi juntos de la misma persona no se cruzan.
  PERFORM pg_advisory_xact_lock(hashtext('checadas|' || p_store || '|' || v_emp));

  SELECT coalesce(array_agg(tipo), '{}') INTO v_hay FROM public.checadas
   WHERE store_id = p_store AND fecha = v_hoy AND empno = v_emp;

  IF p_tipo = ANY (v_hay) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ya_checado');
  END IF;
  IF p_tipo <> 'entrada' AND NOT ('entrada' = ANY (v_hay)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'falta_entrada');
  END IF;
  IF p_tipo <> 'entrada' AND 'salida' = ANY (v_hay) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ya_salio');
  END IF;
  IF p_tipo = 'regresa_comida' AND NOT ('sale_comida' = ANY (v_hay)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'falta_salir_comer');
  END IF;

  INSERT INTO public.checadas (store_id, fecha, empno, tipo, hora, qr_version)
  VALUES (p_store, v_hoy, v_emp, p_tipo, now(), v_ver)
  RETURNING hora INTO v_hora;
  RETURN jsonb_build_object('ok', true, 'tipo', p_tipo, 'hora', v_hora);
END $fn$;
REVOKE ALL ON FUNCTION public.checada_marcar(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checada_marcar(text, text, text, text) TO anon, authenticated;


-- ── 6 · Ley Silla con el QR ─────────────────────────────────
--  Valida el QR y llama a la de siempre (que ya toma el número de la sesión,
--  supabase_sesion_resto.sql). El paso 2 le quita a la app la llamada directa.
CREATE OR REPLACE FUNCTION public.ley_silla_marcar_qr(
  p_store text, p_token text, p_codigo text, p_periodo int, p_accion text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE v_emp text := public.sesion_empno_(p_store, p_token);
BEGIN
  IF v_emp IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_sesion');
  END IF;
  IF public.checador_qr_vigente_(p_store, p_codigo) IS NULL THEN
    RETURN public.checador_qr_rechazo_(p_store, v_emp, p_codigo,
             'ley_silla_' || coalesce(p_periodo::text, '?') || '_' || coalesce(p_accion, '?'));
  END IF;
  RETURN public.ley_silla_marcar(p_store, p_token, v_emp, p_periodo, p_accion);
END $fn$;
REVOKE ALL ON FUNCTION public.ley_silla_marcar_qr(text, text, text, int, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ley_silla_marcar_qr(text, text, text, int, text) TO anon, authenticated;


-- ── 7 · Las mías de hoy ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.checadas_mias(p_store text, p_token text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_emp text := public.sesion_empno_(p_store, p_token);
BEGIN
  IF v_emp IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_sesion');
  END IF;
  RETURN jsonb_build_object('ok', true, 'checadas', coalesce((
    SELECT jsonb_agg(jsonb_build_object('tipo', tipo, 'hora', hora) ORDER BY hora)
      FROM public.checadas
     WHERE store_id = p_store AND empno = v_emp
       AND fecha = (now() AT TIME ZONE 'America/Mexico_City')::date), '[]'::jsonb));
END $fn$;
REVOKE ALL ON FUNCTION public.checadas_mias(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checadas_mias(text, text) TO anon, authenticated;


-- ── 8 · Gerencia: el equipo (hasta 7 días) y el QR ──────────
CREATE OR REPLACE FUNCTION public.checadas_equipo(p_store text, p_token text, p_desde date, p_hasta date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $fn$
BEGIN
  IF NOT public.es_gerencia_(p_store, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso');
  END IF;
  IF p_desde IS NULL OR p_hasta IS NULL OR p_hasta < p_desde OR p_hasta - p_desde > 7 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rango_invalido');
  END IF;
  RETURN jsonb_build_object('ok', true,
    'checadas', coalesce((
      SELECT jsonb_agg(jsonb_build_object('fecha', fecha, 'empno', empno, 'tipo', tipo, 'hora', hora,
                                          'qr', qr_version) ORDER BY fecha, empno, hora)
        FROM public.checadas
       WHERE store_id = p_store AND fecha BETWEEN p_desde AND p_hasta), '[]'::jsonb),
    'rechazos', coalesce((
      SELECT jsonb_agg(jsonb_build_object('fecha', fecha, 'empno', empno, 'que', que, 'hora', hora,
                                          'qr', qr_version) ORDER BY hora)
        FROM public.checadas_rechazos
       WHERE store_id = p_store AND fecha BETWEEN p_desde AND p_hasta), '[]'::jsonb));
END $fn$;
REVOKE ALL ON FUNCTION public.checadas_equipo(text, text, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checadas_equipo(text, text, date, date) TO anon, authenticated;

-- Qué QR está vigente (sin el código: ese no se puede volver a ver).
CREATE OR REPLACE FUNCTION public.checador_qr_info(p_store text, p_token text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE q public.checador_qr%ROWTYPE;
BEGIN
  IF NOT public.es_gerencia_(p_store, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso');
  END IF;
  SELECT * INTO q FROM public.checador_qr WHERE store_id = p_store AND retirado IS NULL;
  RETURN jsonb_build_object('ok', true, 'version', q.version, 'creado', q.creado);
END $fn$;
REVOKE ALL ON FUNCTION public.checador_qr_info(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checador_qr_info(text, text) TO anon, authenticated;

-- QR nuevo: retira el vigente en ese momento y devuelve el código UNA vez.
CREATE OR REPLACE FUNCTION public.checador_qr_generar(p_store text, p_token text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_cod text := encode(extensions.gen_random_bytes(16), 'hex');
  v_ver int;
BEGIN
  IF NOT public.es_gerencia_(p_store, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('checador_qr|' || p_store));
  UPDATE public.checador_qr SET retirado = now() WHERE store_id = p_store AND retirado IS NULL;
  SELECT coalesce(max(version), 0) + 1 INTO v_ver FROM public.checador_qr WHERE store_id = p_store;
  INSERT INTO public.checador_qr (store_id, version, codigo_hash, creado, creado_por)
  VALUES (p_store, v_ver, public.hash_token_(v_cod), now(),
          coalesce(public.sesion_empno_(p_store, p_token), auth.jwt()->>'email'));
  RETURN jsonb_build_object('ok', true, 'codigo', v_cod, 'version', v_ver);
END $fn$;
REVOKE ALL ON FUNCTION public.checador_qr_generar(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checador_qr_generar(text, text) TO anon, authenticated;


-- COMPROBAR (pega todo; esta consulta es la última y su resultado es lo que se ve)
--   funciones_8 = 8 · candados_3 = 3 · tablas_cerradas = true
SELECT
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
    WHERE s.nspname = 'public' AND p.proname IN ('checada_marcar', 'checadas_mias', 'checadas_equipo',
      'checador_qr_valido', 'checador_qr_info', 'checador_qr_generar', 'ley_silla_marcar_qr', 'checador_qr_rechazo_')) AS funciones_8,
  (SELECT count(*) FROM pg_trigger WHERE tgname IN ('checadas_inmutables', 'checadas_sin_truncate', 'rechazos_inmutables')) AS candados_3,
  NOT has_table_privilege('anon', 'public.checadas', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.checador_qr', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.checadas_rechazos', 'SELECT') AS tablas_cerradas;
