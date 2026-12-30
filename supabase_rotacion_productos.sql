-- ============================================================
--  ROTACION DE PRODUCTOS, PRIMERA ENTRADA, PROMO VIGENTE Y COSTO
--  30-dic-2026 (v384 + v385) · solo tablero HES 1217
-- ============================================================
--
--  QUE HACE ESTE ARCHIVO
--  ---------------------
--  1. Agrega `primera_entrada_en` y `previo_a_rotacion` a `public.inventario`
--     (atomico e idempotente) + disparador `inventario_primera_entrada_trg`
--     para guardar la primera vez que un SKU nuevo entra con stock (> 0).
--  2. Crea la tabla `public.producto_costos` (dato ROJO: costo promedio sin
--     IVA del Informe de Articulos Totales de Sonar) con RLS habilitado y
--     acceso directo revocado para PUBLIC, anon y authenticated.
--  3. Crea `public.carga_costos(p_store, p_token, p_filas)` protegida con
--     `es_gerencia_` (gerente y subgerente) para guardar el COSTO PROMEDIO
--     cuando se sube el archivo de Sonar desde Admin.
--  4. Actualiza `public.rotacion_productos(p_store, p_token)` (solo gerencia,
--     `es_gerencia_`) para incluir tambien `precio_pro`, `promo_hasta` (de
--     `promos_vigentes_filas_`) y `costo` (de `producto_costos`).
--
--  Se pega completo en el SQL Editor del proyecto "HES" (rjdrljtujbwooejrpyqv).
--  Es idempotente: volverlo a pegar no borra fechas ni costos ya guardados.
-- ============================================================


-- ── 0 · Vista previa (solo lectura) ─────────────────────────────────────────
SELECT
  count(*) AS sku_existentes_en_inventario,
  count(*) FILTER (WHERE coalesce(onhand, 0) > 0) AS con_bodega,
  count(*) FILTER (WHERE coalesce(exhibicion, 0) > 0) AS con_exhibicion
FROM public.inventario;


-- ── 1 · Columnas de primera entrada en inventario (atomico e idempotente) ──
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


-- ── 3 · Tabla cerrada de costos unitarios (dato ROJO, solo gerencia) ────────
-- Guarda COSTO PROMEDIO sin IVA por SKU, leido del Informe de Articulos
-- Totales de Sonar. Sin politicas abiertas: solo las RPC con es_gerencia_
-- la leen o escriben.
CREATE TABLE IF NOT EXISTS public.producto_costos (
  store_id   text        NOT NULL,
  sku        text        NOT NULL,
  costo      numeric(12,2) NOT NULL CHECK (costo >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, sku)
);

ALTER TABLE public.producto_costos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.producto_costos FROM PUBLIC, anon, authenticated;


-- ── 4 · Carga de costos desde Admin (gerente y subgerente) ──────────────────
DROP FUNCTION IF EXISTS public.carga_costos(text, text, jsonb);

CREATE OR REPLACE FUNCTION public.carga_costos(
  p_store text,
  p_token text,
  p_filas jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  n_guardados int := 0;
BEGIN
  IF NOT public.es_gerencia_(p_store, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'solo_gerencia');
  END IF;

  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'filas_invalidas');
  END IF;

  WITH limpias AS (
    SELECT DISTINCT ON (sku_limpio)
      sku_limpio AS sku,
      costo_num  AS costo
    FROM (
      SELECT
        trim(coalesce(x->>'sku', '')) AS sku_limpio,
        nullif(regexp_replace(coalesce(x->>'costo', ''), '[^0-9.]', '', 'g'), '')::numeric AS costo_num
      FROM jsonb_array_elements(p_filas) x
    ) raw
    WHERE sku_limpio <> ''
      AND costo_num IS NOT NULL
      AND costo_num > 0
    ORDER BY sku_limpio, costo_num DESC
  )
  INSERT INTO public.producto_costos (store_id, sku, costo, updated_at)
  SELECT p_store, l.sku, round(l.costo, 2), now()
    FROM limpias l
  ON CONFLICT (store_id, sku) DO UPDATE
    SET costo      = excluded.costo,
        updated_at = now();

  GET DIAGNOSTICS n_guardados = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'skus', n_guardados);
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'error', SQLSTATE || ': ' || left(SQLERRM, 140));
END $fn$;

REVOKE ALL ON FUNCTION public.carga_costos(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.carga_costos(text, text, jsonb) TO anon, authenticated;


-- ── 5 · Lectura para la pantalla Rotacion (gerente y subgerente) ────────────
DROP FUNCTION IF EXISTS public.rotacion_productos(text, text);

CREATE OR REPLACE FUNCTION public.rotacion_productos(
  p_store text,
  p_token text DEFAULT NULL
)
RETURNS TABLE(
  sku                text,
  descripcion        text,
  precio             numeric,
  precio_pro         numeric,
  promo_hasta        date,
  costo              numeric,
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
  promos_act AS (
    SELECT pv.sku, pv.precio_pro, pv.vigente_hasta
      FROM public.promos_vigentes_filas_(p_store) pv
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
    pr.precio_pro,
    pr.vigente_hasta AS promo_hasta,
    pc.costo,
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
  LEFT JOIN public.catalogo        cat   ON cat.store_id   = p_store AND cat.sku   = ts.sku
  LEFT JOIN inv_vivo               iv    ON iv.sku         = ts.sku
  LEFT JOIN public.inventario      inv   ON inv.store_id   = p_store AND inv.sku   = ts.sku
  LEFT JOIN promos_act             pr    ON pr.sku         = ts.sku
  LEFT JOIN public.producto_costos pc    ON pc.store_id    = p_store AND pc.sku    = ts.sku
  LEFT JOIN ventas_agg             va    ON va.sku         = ts.sku
  LEFT JOIN public.eol             eol_t ON eol_t.store_id = p_store AND eol_t.sku = ts.sku AND NOT eol_t.pausado;
END $fn$;

REVOKE ALL ON FUNCTION public.rotacion_productos(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rotacion_productos(text, text) TO anon, authenticated;


-- ── 6 · Auto-prueba (trigger + costos, se revierte sola) ────────────────────
DO $prueba$
DECLARE
  s      constant text := '1217';
  k_new  constant text := 'PRUEBA-ROT-NUEVO';
  k_old  constant text := 'PRUEBA-ROT-PREVIO';
  f0     timestamptz;
  f1     timestamptz;
  f2     timestamptz;
  f_old  timestamptz;
  c_val  numeric;
BEGIN
  BEGIN
    INSERT INTO public.inventario (store_id, sku, onhand, exhibicion)
    VALUES (s, k_new, 0, 0)
    RETURNING primera_entrada_en INTO f0;
    IF f0 IS NOT NULL THEN
      RAISE EXCEPTION 'Fallo caso 1: SKU en 0 no debia guardar fecha';
    END IF;

    UPDATE public.inventario SET onhand = 2 WHERE store_id = s AND sku = k_new
    RETURNING primera_entrada_en INTO f1;
    IF f1 IS NULL THEN
      RAISE EXCEPTION 'Fallo caso 2: SKU nuevo con stock debia guardar fecha';
    END IF;

    UPDATE public.inventario SET onhand = 0 WHERE store_id = s AND sku = k_new;
    UPDATE public.inventario SET onhand = 5 WHERE store_id = s AND sku = k_new
    RETURNING primera_entrada_en INTO f2;
    IF f2 IS DISTINCT FROM f1 THEN
      RAISE EXCEPTION 'Fallo caso 3: resurtir cambio la primera_entrada_en';
    END IF;

    INSERT INTO public.inventario (store_id, sku, onhand, exhibicion, previo_a_rotacion)
    VALUES (s, k_old, 0, 0, true);
    UPDATE public.inventario SET onhand = 4 WHERE store_id = s AND sku = k_old
    RETURNING primera_entrada_en INTO f_old;
    IF f_old IS NOT NULL THEN
      RAISE EXCEPTION 'Fallo caso 4: SKU previo no debia recibir fecha inventada';
    END IF;

    INSERT INTO public.producto_costos (store_id, sku, costo)
    VALUES (s, k_new, 1234.56)
    RETURNING costo INTO c_val;
    IF c_val <> 1234.56 THEN
      RAISE EXCEPTION 'Fallo caso 5: producto_costos no guardo el costo';
    END IF;

    RAISE EXCEPTION 'PRUEBA_ROTACION_OK';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> 'PRUEBA_ROTACION_OK' THEN
        RAISE;
      END IF;
  END;
END $prueba$;


-- ── 7 · Comprobacion final (puertas cerradas sin llave) ─────────────────────
SELECT
  (SELECT count(*) FROM public.rotacion_productos('1217', 'llave-falsa')) AS lectura_sin_llave_debe_ser_0,
  public.carga_costos('1217', 'llave-falsa', '[{"sku":"999","costo":"100"}]'::jsonb)->>'error' AS carga_sin_llave_debe_ser_solo_gerencia,
  (SELECT rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = 'producto_costos') AS rls_costos_activo,
  (SELECT count(*) FROM pg_trigger WHERE tgname = 'inventario_primera_entrada_trg') AS trigger_activo;
