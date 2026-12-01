-- ============================================================
--  VENTA DEL DÍA EN LA TARJETA DEL ASSURANT — HES 1217 (1-dic-2026)
-- ============================================================
-- Ángel pidió ver, junto al attach y al monto en seguros, la venta acumulada
-- de productos del día SIN IVA.
--
-- `ventas.precio` y `apartados.precio` ya existían (es el precio de la
-- etiqueta, CON IVA: promo, regular o EOL, el que se cotejó contra el ticket).
-- Aquí solo se suma. El IVA lo quita el tablero (÷ 1.16), en un solo sitio.
--
-- Mismo universo que el attach, a propósito: las ventas de hoy que no son de
-- un apartado + los apartados cobrados hoy. Si el número de ventas y el de
-- pesos salieran de conjuntos distintos, no cuadrarían entre sí y nadie
-- sabría cuál creer.
--
-- `sin_precio` cuenta las ventas sin precio capturado: se enseñan como
-- «N sin precio», nunca como $0 (igual que «N sin monto» en seguros).
--
-- Semáforo de datos: ÁMBAR (venta de la tienda). Sale solo por la puerta con
-- llave (`ventas_hoy` + p_token, supabase_lecturas_con_llave.sql) y por
-- `tablero_todo`, que ya revisa la llave al entrar. Nada se publica en archivo.
--
-- Cómo queda:
--   · ventas_hoy__abierta_(p_store)   — la interna, sin permisos (se redefine)
--   · ventas_hoy(p_store, p_token)    — la puerta, con candado (se rehace con
--     el mismo código que la generó en supabase_lecturas_con_llave.sql)
--   `tablero_todo` llama a la interna con SELECT * → recibe las columnas nuevas
--   sin tocarla.
--
-- Se pega completo en el SQL Editor del proyecto "HES". Es idempotente.
-- ============================================================

BEGIN;

-- Cambia lo que devuelve: Postgres obliga a DROP. Se van los GRANT y se
-- vuelven a dar abajo.
DROP FUNCTION IF EXISTS public.ventas_hoy(text, text);
DROP FUNCTION IF EXISTS public.ventas_hoy__abierta_(text);

-- ── 1 · La interna: los mismos conteos y seguros, más la venta en pesos ──
-- El cuerpo es el de supabase_seguro_anios.sql; el attach no cambia.
CREATE FUNCTION public.ventas_hoy__abierta_(p_store text)
RETURNS TABLE (vendedor text, con_seguro bigint, sin_seguro bigint, seguros jsonb,
               venta numeric, sin_precio bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH hoy AS (
    SELECT v.vendedor, v.con_seguro, v.sku, v.seguro_anios, v.precio
    FROM public.ventas v
    WHERE v.store_id = p_store
      AND v.con_seguro IS NOT NULL
      AND (v.vendida_en AT TIME ZONE 'America/Mexico_City')::date
          = (now() AT TIME ZONE 'America/Mexico_City')::date
      AND NOT EXISTS (SELECT 1 FROM public.apartados a WHERE a.venta_id = v.id)

    UNION ALL

    SELECT a.vendedor, a.con_seguro, a.sku, a.seguro_anios, a.precio
    FROM public.apartados a
    WHERE a.store_id = p_store
      AND a.estatus <> 'Cancelado'
      AND a.vendedor IS NOT NULL
      AND (a.creado_en AT TIME ZONE 'America/Mexico_City')::date
          = (now() AT TIME ZONE 'America/Mexico_City')::date
  )
  SELECT h.vendedor,
         count(*) FILTER (WHERE h.con_seguro)     AS con_seguro,
         count(*) FILTER (WHERE NOT h.con_seguro) AS sin_seguro,
         coalesce(jsonb_agg(jsonb_build_object('sku', h.sku, 'anios', h.seguro_anios))
                  FILTER (WHERE h.con_seguro), '[]'::jsonb) AS seguros,
         coalesce(sum(h.precio) FILTER (WHERE h.precio > 0), 0) AS venta,
         count(*) FILTER (WHERE h.precio IS NULL OR h.precio <= 0) AS sin_precio
  FROM hoy h
  GROUP BY h.vendedor;
$$;

REVOKE ALL ON FUNCTION public.ventas_hoy__abierta_(text) FROM PUBLIC, anon, authenticated;

-- ── 2 · La puerta: mismos parámetros + p_token, con candado ──
-- Es el paso 3 de supabase_lecturas_con_llave.sql, solo para ésta: lo que
-- devuelve la puerta se LEE de la interna, así las columnas no se escriben dos
-- veces y no pueden quedar distintas.
DO $do$
DECLARE
  fn    text := 'ventas_hoy';
  v_oid oid;
  v_res text;
BEGIN
  SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = fn || '__abierta_';
  v_res := pg_get_function_result(v_oid);
  EXECUTE format('CREATE FUNCTION public.%I(p_store text, p_token text DEFAULT NULL) RETURNS %s '
                 'LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS %L',
                 fn, v_res,
                 format('BEGIN IF NOT public.candado_ok_(p_store, p_token, %L) THEN RETURN; END IF; '
                        'RETURN QUERY SELECT * FROM public.%I(p_store); END', fn, fn || '__abierta_'));
  EXECUTE format('REVOKE ALL ON FUNCTION public.%I(text, text) FROM PUBLIC', fn);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(text, text) TO anon, authenticated', fn);
END $do$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- COMPROBAR (lo último es lo que enseña el editor):
--   · con llave falsa la puerta no da nada (debe salir 0)
--   · la interna sí trae la venta de hoy (con IVA; el tablero la divide entre 1.16)
SELECT (SELECT count(*) FROM public.ventas_hoy('1217', 'llave-falsa'))               AS puerta_llave_falsa,
       (SELECT sum(venta)      FROM public.ventas_hoy__abierta_('1217'))              AS venta_hoy_con_iva,
       (SELECT sum(sin_precio) FROM public.ventas_hoy__abierta_('1217'))              AS ventas_sin_precio;
