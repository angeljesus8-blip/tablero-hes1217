-- ============================================================
--  EL NÚMERO LO DICE LA SESIÓN: LO QUE QUEDABA — HES 1217 (1-dic-2026)
-- ============================================================
-- Segunda vuelta de la auditoría de gobernanza (ver supabase_quien_por_sesion.sql).
-- Se revisaron las demás funciones que reciben un número de empleado. Tres seguían
-- creyendo el número que MANDA EL TELÉFONO; con su PIN, un asesor desde la consola podía:
--
--   1 · comisiones_lista → mandar el número del gerente y ver las comisiones de TODO el
--       equipo (venta, % de presupuesto, garantías y montos). Dato rojo: es pago.
--   2 · ley_silla_marcar / ley_silla_mias → marcar salida o regreso A NOMBRE DE OTRO, o
--       leer sus marcas. Es el registro de la Ley Silla: tiene peso legal.
--   3 · concurso_participante → dar de alta o de baja a cualquiera en el concurso (solo
--       pedía una sesión; que fuera de gerencia lo decidía la pantalla de Admin).
--
-- Arreglo (en las tiendas con exige_pin, la 1217; las demás quedan igual que hoy):
--   1 y 2 · el número se SUSTITUYE por el de la sesión (quien_sesion_). El gerente sigue
--           viendo a todo el equipo en comisiones porque SU sesión es de gerente.
--   3     · solo gerente o subgerente por la sesión (o el gerente que entró con su correo).
--
-- Se reescribe la definición QUE VIVE EN LA BASE (pg_get_functiondef), no una copia del repo.
-- Idempotente: lo que ya está arreglado se salta.
--
-- ⚠️ REPEGAR después de este archivo cualquiera de estos lo deshace SIN dar error:
--      supabase_comisiones_gerente_correo.sql · supabase_comisiones_privadas.sql ·
--      supabase_ley_silla.sql · supabase_concurso.sql
--    Si se repega alguno, vuelve a pegar ESTE después.
--
-- Requiere: supabase_quien_por_sesion.sql (quien_sesion_), supabase_pin_diario.sql,
--           supabase_exige_pin.sql, supabase_venta_editar.sql (puede_gestionar_).
-- GOBERNANZA: nada se publica; solo cambia quién puede en el servidor.
-- ============================================================

BEGIN;

DO $do$
DECLARE
  fn      text;
  n       int;
  v_oid   oid;
  v_lang  text;
  v_src   text;
  v_nuevo text;
  d       text;
  hechas  int := 0;
  v_marca text := 'supabase_sesion_resto.sql';
BEGIN
  IF to_regprocedure('public.quien_sesion_(text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Falta quien_sesion_: pega antes supabase_quien_por_sesion.sql. No se tocó nada.';
  END IF;

  FOREACH fn IN ARRAY ARRAY['comisiones_lista','ley_silla_marcar','ley_silla_mias','concurso_participante'] LOOP
    SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
     WHERE s.nspname = 'public' AND p.proname = fn
       AND pg_get_function_identity_arguments(p.oid) ~ '(^|, )p_token text(,|$)';
    IF n <> 1 THEN
      RAISE EXCEPTION 'Esperaba UNA % con p_token, hay %. No se tocó nada: avísale a Claude.', fn, n;
    END IF;
    SELECT p.oid, l.lanname, p.prosrc INTO v_oid, v_lang, v_src
      FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
     WHERE s.nspname = 'public' AND p.proname = fn
       AND pg_get_function_identity_arguments(p.oid) ~ '(^|, )p_token text(,|$)';
    IF pg_get_function_identity_arguments(v_oid) !~ '^p_store text,'
       OR pg_get_function_identity_arguments(v_oid) !~ '(^|, )p_empno text(,|$)' THEN
      RAISE EXCEPTION '% no tiene (p_store, …, p_empno): %. No se tocó nada.',
        fn, pg_get_function_identity_arguments(v_oid);
    END IF;

    -- Ya arreglada (se pegó antes): no se toca.
    CONTINUE WHEN position(v_marca in v_src) > 0;

    IF fn = 'comisiones_lista' AND v_lang = 'sql' THEN
      -- Cada p_empno del cuerpo pasa a ser el número de la sesión.
      v_nuevo := '/* El número lo dice la sesión (' || v_marca || ') */'
                 || regexp_replace(v_src, '\mp_empno\M',
                                   'public.quien_sesion_(p_store, p_token, p_empno)', 'g');
    ELSIF fn IN ('ley_silla_marcar','ley_silla_mias') AND v_lang = 'plpgsql' THEN
      -- Al entrar, p_empno se sustituye. ley_silla_marcar copia p_empno a v_emp en DECLARE
      -- (antes del BEGIN), así que v_emp se recalcula también.
      v_nuevo := regexp_replace(v_src, '^([ \t]*BEGIN[ \t\r]*)$',
                   E'\\1\n  -- El número lo dice la sesión, no el teléfono (' || v_marca || E')\n'
                   || '  p_empno := public.quien_sesion_(p_store, p_token, p_empno);'
                   || CASE WHEN v_src ~ '\mv_emp\s+text\s*:=\s*trim\(coalesce\(p_empno'
                           THEN E'\n  v_emp := trim(coalesce(p_empno, \'\'));' ELSE '' END, 'n');
    ELSIF fn = 'concurso_participante' AND v_lang = 'plpgsql' THEN
      v_nuevo := regexp_replace(v_src, '^([ \t]*BEGIN[ \t\r]*)$',
                   E'\\1\n  -- Solo gerencia, por la sesión (' || v_marca || E')\n'
                   || E'  IF coalesce((SELECT t.exige_pin FROM public.tiendas t WHERE t.store_id = p_store), false)\n'
                   || E'     AND NOT coalesce(public.admin_de(p_store), false)\n'
                   || E'     AND NOT public.puede_gestionar_(p_store, coalesce(public.sesion_empno_(p_store, p_token), \'\')) THEN\n'
                   || E'    RETURN jsonb_build_object(\'ok\', false, \'error\', \'solo el gerente o el subgerente cambian quién participa\');\n'
                   || '  END IF;', 'n');
    ELSE
      RAISE EXCEPTION '% está en %, no sé reescribirla. No se tocó nada.', fn, v_lang;
    END IF;

    IF v_nuevo = v_src OR (fn = 'comisiones_lista' AND position('quien_sesion_' in v_nuevo) = 0) THEN
      RAISE EXCEPTION 'No encontré dónde poner el arreglo en %. No se tocó nada: avísale a Claude.', fn;
    END IF;

    d := pg_get_functiondef(v_oid);
    IF position(v_src in d) = 0 THEN
      RAISE EXCEPTION 'La definición de % no trae su cuerpo tal cual. No se tocó nada.', fn;
    END IF;
    EXECUTE replace(d, v_src, v_nuevo);
    hechas := hechas + 1;
    RAISE NOTICE 'Arreglada: %', fn;
  END LOOP;
  RAISE NOTICE 'Funciones arregladas en esta pasada: % (0 = ya estaban)', hechas;
END $do$;

COMMIT;

NOTIFY pgrst, 'reload schema';


-- COMPROBAR (lo último es lo que enseña el editor). Esperado: 4 · true · 0
--   arregladas_4      → las cuatro llevan el arreglo
--   tareas_con_sesion → las tareas del planeador ya piden sesión (supabase_horario_con_sesion.sql)
--   viejas_abiertas_0 → no queda ninguna versión SIN p_token de estas funciones abierta a anon
SELECT
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
    WHERE s.nspname = 'public'
      AND p.proname IN ('comisiones_lista','ley_silla_marcar','ley_silla_mias','concurso_participante')
      AND p.prosrc LIKE '%supabase_sesion_resto.sql%')                                   AS arregladas_4,
  (SELECT count(*) = 2 FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
    WHERE s.nspname = 'public' AND p.proname IN ('tarea_marcar__abierta_','tarea_asignada_marcar__abierta_')) AS tareas_con_sesion,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
    WHERE s.nspname = 'public'
      AND p.proname IN ('comisiones_lista','ley_silla_marcar','ley_silla_mias','concurso_participante')
      AND pg_get_function_identity_arguments(p.oid) !~ '(^|, )p_token text(,|$)'
      AND has_function_privilege('anon', p.oid, 'EXECUTE'))                              AS viejas_abiertas_0;
