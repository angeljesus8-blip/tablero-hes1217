-- ============================================================
--  LO QUE SOLO VE GERENCIA, TAMBIÉN EN EL SERVIDOR — HES 1217 (1-dic-2026)
-- ============================================================
-- Tercera vuelta de la auditoría de gobernanza (ver supabase_sesion_resto.sql).
-- Cuatro lecturas que la PANTALLA solo enseña a gerencia, pero que el servidor le daba a
-- CUALQUIER sesión (un asesor con su PIN, desde la consola):
--
--   · accesorios_reporte → el reporte del mes de Mr Fix que va al Excel regional: ventas de
--     todo el equipo con importes; mueve comisiones. En Captura es solo de gerente y
--     subgerente («📊 Reporte del mes»).                                          🔴
--   · mrfix_dia → «🧾 Lo capturado hoy» de Mr Fix, junto al reporte. Mismo permiso.  🟡
--   · equipo_divergencias → avisos de Admin → Equipo (nombres y por qué no cuadran). 🟡
--   · concurso_participantes_lista → quién está en el concurso, de Admin.            🟡
--
-- Arreglo (solo en las tiendas con exige_pin, la 1217; las demás quedan igual):
--   · las dos de Captura: gerente o subgerente por la SESIÓN (puede_gestionar_ con
--     sesion_empno_), o el gerente que entró con su correo (admin_de);
--   · las dos de Admin: quien tiene Admin (es_gerencia_: ficha con Admin por la sesión, o
--     el correo del gerente).
--   Sin permiso devuelven vacío, igual que con una llave mala: las pantallas ya lo saben leer.
--
-- Se reescribe la definición QUE VIVE EN LA BASE. Tres de ellas son ya la PUERTA con llave de
-- supabase_lecturas_con_llave.sql (la original quedó como <nombre>__abierta_); el permiso se
-- agrega a esa puerta, al principio. Idempotente.
--
-- ⚠️ Repegar supabase_lecturas_con_llave.sql, supabase_mrfix_corregir.sql,
--    supabase_accesorios_reporte.sql, supabase_vendedor_huerfano.sql o supabase_concurso.sql
--    lo deshace SIN dar error. Si se repega alguno, vuelve a pegar ESTE después.
-- Requiere: supabase_pin_diario.sql, supabase_exige_pin.sql, supabase_venta_editar.sql
--           (puede_gestionar_), supabase_lecturas_con_llave.sql.
-- GOBERNANZA: nada se publica; solo cambia quién puede leer en el servidor.
-- ============================================================

BEGIN;

DO $do$
DECLARE
  fn      text;
  n       int;
  v_oid   oid;
  v_src   text;
  v_nuevo text;
  v_cond  text;
  d       text;
  hechas  int := 0;
  v_marca text := 'supabase_lecturas_gerencia.sql';
BEGIN
  FOREACH fn IN ARRAY ARRAY['accesorios_reporte','mrfix_dia','equipo_divergencias','concurso_participantes_lista'] LOOP
    SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
     WHERE s.nspname = 'public' AND p.proname = fn
       AND pg_get_function_identity_arguments(p.oid) ~ '(^|, )p_token text(,|$)';
    IF n <> 1 THEN
      RAISE EXCEPTION 'Esperaba UNA % con p_token, hay %. No se tocó nada: avísale a Claude.', fn, n;
    END IF;
    SELECT p.oid, p.prosrc INTO v_oid, v_src
      FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
     WHERE s.nspname = 'public' AND p.proname = fn AND l.lanname = 'plpgsql'
       AND pg_get_function_identity_arguments(p.oid) ~ '(^|, )p_token text(,|$)';
    IF v_oid IS NULL THEN
      RAISE EXCEPTION '% no está en plpgsql: no sé reescribirla. No se tocó nada: avísale a Claude.', fn;
    END IF;
    IF pg_get_function_identity_arguments(v_oid) !~ '^p_store text,'
       OR pg_get_function_result(v_oid) !~* '^(TABLE|SETOF)' THEN
      RAISE EXCEPTION '% no tiene la forma esperada (p_store …, RETURNS TABLE): % → %. No se tocó nada.',
        fn, pg_get_function_identity_arguments(v_oid), pg_get_function_result(v_oid);
    END IF;

    -- Ya arreglada (se pegó antes): no se toca.
    CONTINUE WHEN position(v_marca in v_src) > 0;

    v_cond := CASE WHEN fn IN ('accesorios_reporte','mrfix_dia')
      THEN 'NOT coalesce(public.admin_de(p_store), false) '
           || 'AND NOT public.puede_gestionar_(p_store, coalesce(public.sesion_empno_(p_store, p_token), ''''))'
      ELSE 'NOT public.es_gerencia_(p_store, p_token)' END;

    -- Al principio del cuerpo: si la tienda exige PIN y la sesión no es de gerencia, vacío.
    v_nuevo := regexp_replace(v_src, '\mBEGIN\M',
      'BEGIN /* Solo gerencia, por la sesión (' || v_marca || ') */ '
      || 'IF coalesce((SELECT t.exige_pin FROM public.tiendas t WHERE t.store_id = p_store), false) '
      || 'AND ' || v_cond || ' THEN RETURN; END IF; ');

    IF v_nuevo = v_src THEN
      RAISE EXCEPTION 'No encontré dónde poner el arreglo en %. No se tocó nada: avísale a Claude.', fn;
    END IF;

    d := pg_get_functiondef(v_oid);
    IF position(v_src in d) = 0 THEN
      RAISE EXCEPTION 'La definición de % no trae su cuerpo tal cual. No se tocó nada.', fn;
    END IF;
    EXECUTE replace(d, v_src, v_nuevo);
    hechas := hechas + 1;
    RAISE NOTICE 'Solo gerencia: %', fn;
  END LOOP;
  RAISE NOTICE 'Funciones arregladas en esta pasada: % (0 = ya estaban)', hechas;
END $do$;

COMMIT;

NOTIFY pgrst, 'reload schema';


-- COMPROBAR (lo último es lo que enseña el editor). Esperado: 4 · 0
--   solo_gerencia_4   → las cuatro llevan el permiso
--   internas_abiertas_0 → ninguna versión interna (__abierta_) quedó abierta a anon
SELECT
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
    WHERE s.nspname = 'public'
      AND p.proname IN ('accesorios_reporte','mrfix_dia','equipo_divergencias','concurso_participantes_lista')
      AND p.prosrc LIKE '%supabase_lecturas_gerencia.sql%')                       AS solo_gerencia_4,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
    WHERE s.nspname = 'public'
      AND p.proname IN ('accesorios_reporte__abierta_','equipo_divergencias__abierta_','concurso_participantes_lista__abierta_')
      AND has_function_privilege('anon', p.oid, 'EXECUTE'))                       AS internas_abiertas_0;
