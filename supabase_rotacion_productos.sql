-- ============================================================
--  ROTACION DE PRODUCTOS Y PRIMERA ENTRADA EN INVENTARIO
--  30-dic-2026 · solo tablero HES 1217
-- ============================================================
--
--  QUE HACE ESTE ARCHIVO
--  ---------------------
--  1. Agrega dos columnas a `public.inventario`:
--       - `primera_entrada_en` (timestamptz): fecha del primer Sonar o carga
--         de exhibicion donde un SKU NUEVO entra con existencia (> 0).
--       - `previo_a_rotacion` (boolean): marca los SKU que ya existian antes
--         de activar esto para NO inventarles fecha cuando un agotado viejo
--         se vuelva a resurtir.
--  2. Crea el disparador `inventario_primera_entrada_trg` en `public.inventario`
--     (BEFORE INSERT OR UPDATE OF onhand, exhibicion) para llenar
--     `primera_entrada_en` una sola vez en todo SKU nuevo que pase a > 0.
--     Vive en un trigger (no dentro de `carga_catalogo`) para que repegar
--     `supabase_cargas_admin.sql` nunca lo apague en silencio.
--  3. Crea la funcion de solo lectura `public.rotacion_productos(p_store, p_token)`
--     protegida con `es_gerencia_(p_store, p_token)` (gerente por correo o
--     gerencia con PIN diario). Sin permiso de gerencia devuelve 0 filas.
--
--  Se pega completo en el SQL Editor del proyecto "HES" (rjdrljtujbwooejrpyqv).
--  Es idempotente: pegarlo una segunda vez no borra fechas ya guardadas.
-- ============================================================


-- ── 0 · Vista previa (solo lectura: cuantos SKU previos se van a marcar) ────
SELECT
  count(*) AS sku_existentes_en_inventario,
  count(*) FILTER (WHERE coalesce(onhand, 0) > 0) AS con_bodega,
  count(*) FILTER (WHERE coalesce(exhibicion, 0) > 0) AS con_exhibicion,
  count(*) FILTER (WHERE coalesce(onhand, 0) = 0 AND coalesce(exhibicion, 0) = 0) AS en_cero
FROM public.inventario;


-- ── 1 · Columnas nuevas + marca de SKU previos (atomico e idempotente) ──────
DO $mig$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name   = 'inventario'
       AND column_name  = 'primera_entrada_en'
  ) THEN
    ALTER TABLE public.inventario
      ADD COLUMN primera_entrada_en timestamptz,
      ADD COLUMN previo_a_rotacion  boolean NOT NULL DEFAULT false;

    -- Todo lo que ya estaba en `inventario` antes de hoy queda marcado como
    -- previo: nunca se le inventara una fecha de primera llegada al resurtirse.
    UPDATE public.inventario
       SET previo_a_rotacion = true;
  END IF;
END $mig$;


-- ── 2 · Disparador: guarda la primera vez que un SKU nuevo entra con stock ──
CREATE OR REPLACE FUNCTION public.inventario_marcar_primera_entrada_()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $trg$
BEGIN
  IF NEW.primera_entrada_en IS NULL
     AND NOT coalesce(NEW.previo_a_rotacion, false)
     AND (coalesce(NEW.onhand, 0) > 0 OR coalesce(NEW.exhibicion, 0) > 0) THEN
    NEW.primera_entrada_en := now();
  END IF;
  RETURN NEW;
END $trg$;

REVOKE ALL ON FUNCTION public.inventario_marcar_primera_entrada_() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS inventario_primera_entrada_trg ON public.inventario;
CREATE TRIGGER inventario_primera_entrada_trg
  BEFORE INSERT OR UPDATE OF onhand, exhibicion ON public.inventario
  FOR EACH ROW EXECUTE FUNCTION public.inventario_marcar_primera_entrada_();


-- ── 3 · Lectura para la pantalla Rotacion (solo gerencia) ───────────────────
DROP FUNCTION IF EXISTS public.rotacion_productos(text, text);

CREATE OR REPLACE FUNCTION public.rotacion_productos(
  p_store text,
  p_token text DEFAULT NULL
)
RETURNS TABLE(
  sku                text,
  descripcion        text,
  precio             numeric,
  vigente            boolean,
  es_eol             boolean,
  stock              integer,
  exhibicion         integer,
  primera_entrada_en timestamptz,
  previo_a_rotacion  boolean,
  vendidas           integer,
  primera_venta      date,
  ultima_venta       date,
  dias_sin_venta     integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  IF NOT public.es_gerencia_(p_store, p_token) THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH inv_vivo AS (
    SELECT ivf.sku, ivf.stock, ivf.exhibicion, ivf.exh_vendida
      FROM public.inventario_vivo_filas_(p_store) ivf
  ),
  ventas_agg AS (
    SELECT
      v.sku,
      greatest(0, coalesce(sum(CASE WHEN v.tipo = 'devolucion' THEN -1 ELSE 1 END), 0))::int AS vendidas,
      min(v.dia_venta) FILTER (WHERE coalesce(v.tipo, 'venta') <> 'devolucion') AS primera_venta,
      max(v.dia_venta) FILTER (WHERE coalesce(v.tipo, 'venta') <> 'devolucion') AS ultima_venta,
      (array_agg(v.descripcion ORDER BY v.vendida_en DESC) FILTER (WHERE coalesce(v.descripcion, '') <> ''))[1] AS desc_venta,
      (array_agg(v.precio ORDER BY v.vendida_en DESC) FILTER (WHERE v.precio IS NOT NULL))[1] AS precio_venta
    FROM public.ventas v
    WHERE v.store_id = p_store
      AND v.sku IS NOT NULL
      AND v.sku <> ''
    GROUP BY v.sku
  ),
  todos_skus AS (
    SELECT c.sku FROM public.catalogo c WHERE c.store_id = p_store
    UNION
    SELECT va.sku FROM ventas_agg va
  )
  SELECT
    ts.sku,
    coalesce(nullif(cat.descripcion, ''), va.desc_venta, ts.sku) AS descripcion,
    coalesce(cat.precio, va.precio_venta) AS precio,
    coalesce(cat.vigente, false) AS vigente,
    (eol_t.sku IS NOT NULL) AS es_eol,
    coalesce(iv.stock, 0)::int AS stock,
    greatest(0, coalesce(iv.exhibicion, 0) - coalesce(iv.exh_vendida, 0))::int AS exhibicion,
    inv.primera_entrada_en,
    coalesce(inv.previo_a_rotacion, false) AS previo_a_rotacion,
    coalesce(va.vendidas, 0)::int AS vendidas,
    va.primera_venta,
    va.ultima_venta,
    CASE
      WHEN va.ultima_venta IS NOT NULL
        THEN ((now() AT TIME ZONE 'America/Mexico_City')::date - va.ultima_venta)::int
      ELSE NULL
    END AS dias_sin_venta
  FROM todos_skus ts
  LEFT JOIN public.catalogo   cat   ON cat.store_id   = p_store AND cat.sku   = ts.sku
  LEFT JOIN inv_vivo          iv    ON iv.sku         = ts.sku
  LEFT JOIN public.inventario inv   ON inv.store_id   = p_store AND inv.sku   = ts.sku
  LEFT JOIN ventas_agg        va    ON va.sku         = ts.sku
  LEFT JOIN public.eol        eol_t ON eol_t.store_id = p_store AND eol_t.sku = ts.sku AND NOT eol_t.pausado;
END $fn$;

REVOKE ALL ON FUNCTION public.rotacion_productos(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rotacion_productos(text, text) TO anon, authenticated;


-- ── 4 · Auto-prueba del disparador (se revierte sola, no deja basura) ───────
DO $prueba$
DECLARE
  s      constant text := '1217';
  k_new  constant text := 'PRUEBA-ROT-NUEVO';
  k_old  constant text := 'PRUEBA-ROT-PREVIO';
  f0     timestamptz;
  f1     timestamptz;
  f2     timestamptz;
  f_old  timestamptz;
BEGIN
  BEGIN
    -- Caso 1: SKU nuevo entra en 0 (ej. preventa) -> NO guarda fecha todavia
    INSERT INTO public.inventario (store_id, sku, onhand, exhibicion)
    VALUES (s, k_new, 0, 0)
    RETURNING primera_entrada_en INTO f0;
    IF f0 IS NOT NULL THEN
      RAISE EXCEPTION 'Fallo caso 1: SKU en 0 no debia guardar fecha';
    END IF;

    -- Caso 2: Llega existencia por primera vez -> SI guarda fecha
    UPDATE public.inventario SET onhand = 2 WHERE store_id = s AND sku = k_new
    RETURNING primera_entrada_en INTO f1;
    IF f1 IS NULL THEN
      RAISE EXCEPTION 'Fallo caso 2: SKU nuevo con stock debia guardar fecha';
    END IF;

    -- Caso 3: Baja a 0 y vuelve a resurtirse -> conserva la MISMA primera fecha
    UPDATE public.inventario SET onhand = 0 WHERE store_id = s AND sku = k_new;
    UPDATE public.inventario SET onhand = 5 WHERE store_id = s AND sku = k_new
    RETURNING primera_entrada_en INTO f2;
    IF f2 IS DISTINCT FROM f1 THEN
      RAISE EXCEPTION 'Fallo caso 3: resurtir cambio la primera_entrada_en';
    END IF;

    -- Caso 4: SKU previo (ya existia en 0 antes de hoy) se resurte -> NO inventa fecha
    INSERT INTO public.inventario (store_id, sku, onhand, exhibicion, previo_a_rotacion)
    VALUES (s, k_old, 0, 0, true);
    UPDATE public.inventario SET onhand = 4 WHERE store_id = s AND sku = k_old
    RETURNING primera_entrada_en INTO f_old;
    IF f_old IS NOT NULL THEN
      RAISE EXCEPTION 'Fallo caso 4: SKU previo no debia recibir fecha inventada';
    END IF;

    RAISE EXCEPTION 'PRUEBA_ROTACION_OK';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> 'PRUEBA_ROTACION_OK' THEN
        RAISE;
      END IF;
  END;
END $prueba$;


-- ── 5 · Comprobacion final (puerta cerrada sin llave debe dar 0) ────────────
SELECT
  (SELECT count(*) FROM public.rotacion_productos('1217', 'llave-falsa')) AS puerta_sin_llave_debe_ser_0,
  (SELECT count(*) FROM public.inventario WHERE previo_a_rotacion)        AS sku_marcados_previos,
  (SELECT count(*) FROM pg_trigger WHERE tgname = 'inventario_primera_entrada_trg') AS trigger_activo;
