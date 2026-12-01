-- ============================================================
--  HORARIO: GERENCIA CON PIN — HES 1217 (30-nov-2026) · Fase 3d del plan del login (parte 2)
-- ============================================================
-- El horario entraba en «modo gerente» (publicar, encargos, tareas hechas, Ley Silla del equipo,
-- avisos de la semana) SOLO con la sesión de correo: lee y escribe directo a las tablas (RLS con
-- admin_de) y sus funciones piden admin_de, que mira auth.uid(). Con el PIN nunca se era gerente.
--
-- Aquí, todo lo de gerencia acepta TAMBIÉN la sesión de PIN de gerencia (es_gerencia_: correo
-- con admin_de, o sesión personal de alguien con Admin). Quién puede no cambia: gerente y
-- subgerente, como hoy con correo. Las demás tiendas siguen igual (con su correo).
--   A · avisos_semana_guardar, ley_silla_equipo, ley_silla_capturar, ley_silla_mias: su revisión
--       admin_de(p_store) pasa a es_gerencia_(p_store, p_token) (y reciben p_token si no lo tenían).
--       Se reescribe la definición QUE VIVE EN LA BASE, no una copia del repo.
--   B · Funciones nuevas para lo que el horario escribía directo a las tablas: configuración
--       (publicar), encargos y tareas hechas. Y gerencia_ok, para que el horario sepa si abrir el
--       modo gerente con el PIN.
--
-- Requiere: supabase_pin_diario.sql (es_gerencia_). Idempotente.
-- GOBERNANZA: todo pasa por es_gerencia_ en el servidor; nada se publica.
-- ============================================================

-- ── A · Las cuatro que pedían el correo ──
DO $do$
DECLARE fn text; n int; v_oid oid; d text; v_ident text; v_tenia boolean;
BEGIN
  FOREACH fn IN ARRAY ARRAY['avisos_semana_guardar','ley_silla_equipo','ley_silla_capturar','ley_silla_mias'] LOOP
    SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname = 'public' AND p.proname = fn;
    IF n <> 1 THEN RAISE EXCEPTION 'Esperaba UNA %, hay %. No se tocó nada: avísale a Claude.', fn, n; END IF;
    SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname = 'public' AND p.proname = fn;
    d := pg_get_functiondef(v_oid);
    IF d !~ 'public\.admin_de\(p_store\)' THEN
      RAISE NOTICE '% ya no llama admin_de(p_store) (¿ya se pegó?): se deja como está', fn;
      CONTINUE;
    END IF;
    v_ident := pg_get_function_identity_arguments(v_oid);
    v_tenia := v_ident ~ '(^|, )p_token text';
    d := regexp_replace(d, 'public\.admin_de\(p_store\)', 'public.es_gerencia_(p_store, p_token)', 'g');
    IF NOT v_tenia THEN
      d := regexp_replace(d, '\)\n RETURNS', ', p_token text DEFAULT NULL)' || E'\n' || ' RETURNS');   -- solo la primera: la firma
      EXECUTE format('DROP FUNCTION public.%I(%s)', fn, v_ident);   -- si no, quedarían dos y PostgREST no sabría cuál usar
    END IF;
    EXECUTE d;
    SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname = 'public' AND p.proname = fn;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', fn, pg_get_function_identity_arguments(v_oid));
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO anon, authenticated', fn, pg_get_function_identity_arguments(v_oid));
    RAISE NOTICE '% ahora acepta la sesión de PIN de gerencia', fn;
  END LOOP;
END $do$;


-- ── B · Lo que el horario escribía directo a las tablas ──

-- ¿Abro el modo gerente? (solo dice sí/no de la propia sesión)
CREATE OR REPLACE FUNCTION public.gerencia_ok(p_store text, p_token text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$ SELECT public.es_gerencia_(p_store, p_token); $$;

-- Configuración del horario (publicar)
CREATE OR REPLACE FUNCTION public.horario_config_leer(p_store text, p_token text, p_clave text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
  SELECT h.contenido FROM public.horarios_config h
   WHERE h.store_id = p_store AND h.clave = p_clave AND public.es_gerencia_(p_store, p_token);
$$;

CREATE OR REPLACE FUNCTION public.horario_config_guardar(p_store text, p_token text, p_clave text, p_contenido jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  IF NOT public.es_gerencia_(p_store, p_token) THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso'); END IF;
  IF coalesce(p_clave, '') !~ '^[a-z0-9_]{2,40}$' THEN RETURN jsonb_build_object('ok', false, 'error', 'clave_invalida'); END IF;
  INSERT INTO public.horarios_config (store_id, clave, contenido, updated_at)
  VALUES (p_store, p_clave, p_contenido, now())
  ON CONFLICT (store_id, clave) DO UPDATE SET contenido = excluded.contenido, updated_at = now();
  RETURN jsonb_build_object('ok', true);
END $$;

-- Encargos (gerencia): la misma lista que leía de la tabla
CREATE OR REPLACE FUNCTION public.encargos_gerencia_lista(p_store text, p_token text, p_desde date, p_hasta date)
RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
  SELECT CASE WHEN public.es_gerencia_(p_store, p_token) THEN coalesce((
    SELECT json_agg(json_build_object('id', t.id, 'fecha', t.fecha, 'para_empno', t.para_empno, 'texto', t.texto,
                                      'hecha_en', t.hecha_en, 'hecha_por', t.hecha_por) ORDER BY t.fecha)
      FROM public.tareas_asignadas t
     WHERE t.store_id = p_store
       AND ((t.fecha BETWEEN p_desde AND p_hasta) OR (t.fecha < p_desde AND t.hecha_en IS NULL))
  ), '[]'::json) ELSE NULL END;
$$;

CREATE OR REPLACE FUNCTION public.encargo_crear(p_store text, p_token text, p_fecha date, p_para text, p_texto text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE v_id bigint;
BEGIN
  IF NOT public.es_gerencia_(p_store, p_token) THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso'); END IF;
  IF length(trim(coalesce(p_texto, ''))) = 0 OR length(p_texto) > 300 THEN RETURN jsonb_build_object('ok', false, 'error', 'texto_invalido'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.empleados e WHERE e.store_id = p_store AND e.empno = p_para AND e.activo) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_existe');
  END IF;
  INSERT INTO public.tareas_asignadas (store_id, fecha, para_empno, texto)
  VALUES (p_store, p_fecha, p_para, trim(p_texto)) RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $$;

CREATE OR REPLACE FUNCTION public.encargo_borrar(p_store text, p_token text, p_id bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE v_n int;
BEGIN
  IF NOT public.es_gerencia_(p_store, p_token) THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso'); END IF;
  DELETE FROM public.tareas_asignadas WHERE store_id = p_store AND id = p_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', v_n > 0, 'error', CASE WHEN v_n = 0 THEN 'no_existe' END);
END $$;

CREATE OR REPLACE FUNCTION public.encargo_marcar_gerencia(p_store text, p_token text, p_id bigint, p_hecha boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
DECLARE v_n int;
BEGIN
  IF NOT public.es_gerencia_(p_store, p_token) THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso'); END IF;
  UPDATE public.tareas_asignadas
     SET hecha_en = CASE WHEN p_hecha THEN now() END, hecha_por = NULL
   WHERE store_id = p_store AND id = p_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', v_n > 0, 'error', CASE WHEN v_n = 0 THEN 'no_existe' END);
END $$;

-- Tareas hechas (gerencia ve y marca las de todos)
CREATE OR REPLACE FUNCTION public.tareas_hechas_gerencia_lista(p_store text, p_token text, p_anio int, p_semana int)
RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
  SELECT CASE WHEN public.es_gerencia_(p_store, p_token) THEN coalesce((
    SELECT json_agg(json_build_object('tarea', t.tarea, 'dia', t.dia, 'hecha_por', t.hecha_por))
      FROM public.tareas_hechas t WHERE t.store_id = p_store AND t.anio = p_anio AND t.semana = p_semana
  ), '[]'::json) ELSE NULL END;
$$;

CREATE OR REPLACE FUNCTION public.tarea_hecha_gerencia(p_store text, p_token text, p_anio int, p_semana int, p_tarea text, p_dia int, p_hecha boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  IF NOT public.es_gerencia_(p_store, p_token) THEN RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso'); END IF;
  IF p_hecha THEN
    INSERT INTO public.tareas_hechas (store_id, anio, semana, tarea, dia)
    VALUES (p_store, p_anio, p_semana, p_tarea, p_dia) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.tareas_hechas
     WHERE store_id = p_store AND anio = p_anio AND semana = p_semana AND tarea = p_tarea AND dia = p_dia;
  END IF;
  RETURN jsonb_build_object('ok', true);
EXCEPTION WHEN check_violation THEN
  RETURN jsonb_build_object('ok', false, 'error', 'tarea_o_dia_invalido');
END $$;

DO $do$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['gerencia_ok(text, text)', 'horario_config_leer(text, text, text)', 'horario_config_guardar(text, text, text, jsonb)',
                           'encargos_gerencia_lista(text, text, date, date)', 'encargo_crear(text, text, date, text, text)',
                           'encargo_borrar(text, text, bigint)', 'encargo_marcar_gerencia(text, text, bigint, boolean)',
                           'tareas_hechas_gerencia_lista(text, text, integer, integer)',
                           'tarea_hecha_gerencia(text, text, integer, integer, text, integer, boolean)'] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION public.' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.' || f || ' TO anon, authenticated';
  END LOOP;
END $do$;

NOTIFY pgrst, 'reload schema';

-- COMPROBAR: con una llave falsa nada abre. Esperado: false, null, null.
SELECT public.gerencia_ok('1217', 'llave-falsa') AS gerencia_con_llave_falsa,
       public.horario_config_leer('1217', 'llave-falsa', 'equipo') AS config_con_llave_falsa,
       public.encargos_gerencia_lista('1217', 'llave-falsa', current_date, current_date) AS encargos_con_llave_falsa;
