-- ============================================================
--  LA CUENTA DE LA AUDITORÍA NO ES UNA DIVERGENCIA — HES 1217 (1-dic-2026)
-- ============================================================
-- pruebas/auditoria_con_sesion.mjs entra a la base como un asesor de prueba (ficha
-- «AUDITORIA PRUEBA», Asesor de Tienda, sin Admin) para intentar lo que es solo de
-- gerencia. Esa ficha no vende, así que no tiene nombre de reporte ni está en la lista
-- de vendedores, y Admin → Equipo la enseñaría dos veces en «Divergencias».
--
-- Arreglo: equipo_divergencias deja fuera las fichas cuyo nombre empieza con AUDITORIA.
-- Se reescribe la definición QUE VIVE EN LA BASE (pg_get_functiondef). Idempotente.
--
-- ⚠️ Repegar supabase_vendedor_huerfano.sql lo deshace (solo vuelve el aviso de más).
-- GOBERNANZA: nada se publica; no cambia ningún permiso.
-- ============================================================

DO $do$
DECLARE v_oid oid; v_src text; v_nuevo text; d text;
BEGIN
  SELECT p.oid, p.prosrc INTO v_oid, v_src FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'equipo_divergencias';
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
    RAISE EXCEPTION 'equipo_divergencias no tiene la forma esperada (dos «AND e.activo»). No se tocó nada: avísale a Claude.';
  END IF;
  d := pg_get_functiondef(v_oid);
  EXECUTE replace(d, v_src, v_nuevo);
  RAISE NOTICE 'equipo_divergencias ya no cuenta la ficha de la auditoría';
END $do$;

NOTIFY pgrst, 'reload schema';

-- COMPROBAR (lo último es lo que enseña el editor). Esperado: true
SELECT prosrc LIKE '%AUDITORIA%' AS divergencias_sin_auditoria
  FROM pg_proc WHERE proname = 'equipo_divergencias' AND pronamespace = 'public'::regnamespace;
