-- ============================================================
--  LA CUENTA DE LA AUDITORÍA NO ES UNA DIVERGENCIA — HES 1217 (1-dic-2026)
-- ============================================================
-- pruebas/auditoria_con_sesion.mjs entra a la base como un asesor de prueba (ficha
-- «AUDITORIA PRUEBA», Asesor de Tienda, sin Admin) para intentar lo que es solo de
-- gerencia. Esa ficha no vende, así que no tiene nombre de reporte ni está en la lista
-- de vendedores, y Admin → Equipo la enseñaría dos veces en «Divergencias».
--
-- Arreglo: equipo_divergencias deja fuera las fichas cuyo nombre empieza con AUDITORIA.
-- Desde supabase_lecturas_con_llave.sql la función viva es una PUERTA con llave y el cuerpo
-- real está en equipo_divergencias__abierta_: el filtro va en la interna (si no existe, en la
-- de siempre).
-- Se reescribe la definición QUE VIVE EN LA BASE (pg_get_functiondef). Idempotente.
--
-- ⚠️ Repegar supabase_vendedor_huerfano.sql (y después supabase_lecturas_con_llave.sql) lo deshace:
--    solo vuelve el aviso de más. Repega éste después.
-- GOBERNANZA: nada se publica; no cambia ningún permiso.
-- ============================================================

DO $do$
DECLARE v_oid oid; v_src text; v_nuevo text; d text; v_fn text;
BEGIN
  v_fn := CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
                             WHERE s.nspname = 'public' AND p.proname = 'equipo_divergencias__abierta_')
               THEN 'equipo_divergencias__abierta_' ELSE 'equipo_divergencias' END;
  SELECT p.oid, p.prosrc INTO v_oid, v_src FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = v_fn;
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'No encontré equipo_divergencias. No se tocó nada: avísale a Claude.';
  END IF;
  IF position('AUDITORIA' in v_src) > 0 THEN
    RAISE NOTICE 'Ya estaba: no se tocó';
    RETURN;
  END IF;
  -- Las dos ramas que miran a `empleados` filtran «AND e.activo»: ahí se agrega el filtro.
  v_nuevo := regexp_replace(v_src, '(AND\s+e\.activo)(?!\s*=)',
                            '\1 AND upper(e.nombre) NOT LIKE ''AUDITORIA%''', 'g');
  IF v_nuevo = v_src OR (length(v_nuevo) - length(v_src)) <> 2 * length(' AND upper(e.nombre) NOT LIKE ''AUDITORIA%''') THEN
    RAISE EXCEPTION '% no tiene la forma esperada (dos «AND e.activo»). No se tocó nada: avísale a Claude.', v_fn;
  END IF;
  d := pg_get_functiondef(v_oid);
  EXECUTE replace(d, v_src, v_nuevo);
  RAISE NOTICE '% ya no cuenta la ficha de la auditoría', v_fn;
END $do$;

NOTIFY pgrst, 'reload schema';

-- COMPROBAR (lo último es lo que enseña el editor). Esperado: true
SELECT bool_or(prosrc LIKE '%AUDITORIA%') AS divergencias_sin_auditoria
  FROM pg_proc WHERE proname IN ('equipo_divergencias', 'equipo_divergencias__abierta_')
   AND pronamespace = 'public'::regnamespace;
