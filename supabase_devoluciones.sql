-- ============================================================
-- DEVOLUCIONES EN CAPTURA DE SERIES — HES 1217 (28-dic-2026)
-- ============================================================
-- Qué cambia en la base:
--   1. Columna `tipo` en `public.ventas` ('venta' | 'devolucion', default 'venta').
--   2. Restricción única por día: pasa de (store_id, serie, dia_venta) a
--      (store_id, serie, dia_venta, tipo), para que una venta y su devolución
--      puedan coexistir el mismo día sin abrir la puerta a doble captura.
--   3. Índice por (store_id, upper(serie), vendida_en DESC) para buscar la
--      venta original al escanear un equipo devuelto.
--   4. Nueva función `venta_buscar_serie` (solo gerencia): trae la última venta
--      de esa serie para autollenar SKU, precio, asesor y seguro.
--   5. `venta_guardar`: acepta `p_tipo` ('venta' por defecto, 'devolucion' solo
--      para gerencia en tiendas con exige_pin).
--   6. `corte_tomar_` e `inventario_vivo_filas_`: las devoluciones suman +1 al
--      stock disponible de bodega (restan -1 al contador de vendido).
--   7. `ventas_hoy__abierta_`: las devoluciones del día descuentan venta, piezas
--      con/sin seguro y monto de seguro (`signo: -1` en `seguros`).
--   8. `ventas_detalle__abierta_` y `ventas_detalle`: agregan columna `tipo` al
--      final para mostrar devoluciones en rojo y negativo en «Ventas del día».
--   9. `venta_editar`: al corregir SKU en una devolución, ajusta el corte con
--      el signo correcto.
--
-- Reversa disponible en Drive (`SQL Celular/deshacer_supabase_devoluciones.sql`).
-- GOBERNANZA: sin datos de personas ni credenciales.
-- ============================================================

-- ── 1 · Columna `tipo`, restricción única e índice ───────────
ALTER TABLE public.ventas
  ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'venta';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.ventas'::regclass
       AND conname = 'ventas_tipo_check'
  ) THEN
    ALTER TABLE public.ventas
      ADD CONSTRAINT ventas_tipo_check CHECK (tipo IN ('venta', 'devolucion'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.ventas'::regclass
       AND conname = 'ventas_serie_tipo_por_dia'
  ) THEN
    ALTER TABLE public.ventas DROP CONSTRAINT IF EXISTS ventas_serie_por_dia;
    ALTER TABLE public.ventas
      ADD CONSTRAINT ventas_serie_tipo_por_dia UNIQUE (store_id, serie, dia_venta, tipo);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ventas_store_serie_reciente
  ON public.ventas (store_id, upper(serie), vendida_en DESC);

COMMENT ON COLUMN public.ventas.tipo IS
  'Tipo de movimiento: ''venta'' (salida normal) o ''devolucion'' (regreso de equipo, solo gerencia).';


-- ── 2 · Buscar última venta de una serie (autollenado de devolución) ──
CREATE OR REPLACE FUNCTION public.venta_buscar_serie(
  p_store text,
  p_token text,
  p_serie text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_exige boolean;
  v_emp   text;
  v_serie text := upper(trim(coalesce(p_serie, '')));
  v       record;
  v_dev   date;
BEGIN
  IF NOT public.candado_ok_(p_store, p_token, 'venta_buscar_serie') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_autorizado');
  END IF;

  SELECT coalesce(t.exige_pin, false) INTO v_exige
    FROM public.tiendas t WHERE t.store_id = p_store;

  v_emp := public.sesion_empno_(p_store, p_token);
  IF coalesce(v_exige, false)
     AND NOT public.es_gerencia_(p_store, p_token)
     AND NOT public.puede_gestionar_(p_store, coalesce(v_emp, '')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'solo gerencia puede registrar devoluciones');
  END IF;

  IF v_serie = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin serie');
  END IF;

  SELECT id, serie, sku, descripcion, precio, vendedor, con_seguro,
         seguro_anios, dia_venta, de_exhibicion, vendida_en
    INTO v
    FROM public.ventas
   WHERE store_id = p_store
     AND upper(trim(serie)) = v_serie
     AND tipo = 'venta'
   ORDER BY vendida_en DESC, id DESC
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'encontrada', false);
  END IF;

  SELECT max(dia_venta) INTO v_dev
    FROM public.ventas
   WHERE store_id = p_store
     AND upper(trim(serie)) = v_serie
     AND tipo = 'devolucion'
     AND vendida_en >= v.vendida_en;

  RETURN jsonb_build_object(
    'ok', true,
    'encontrada', true,
    'ya_devuelta', (v_dev IS NOT NULL),
    'ultima_devolucion', v_dev,
    'venta', jsonb_build_object(
      'serie',         v.serie,
      'sku',           v.sku,
      'descripcion',   v.descripcion,
      'precio',        v.precio,
      'vendedor',      v.vendedor,
      'con_seguro',    v.con_seguro,
      'seguro_anios',  v.seguro_anios,
      'dia_venta',     v.dia_venta,
      'de_exhibicion', v.de_exhibicion
    )
  );
END $fn$;

REVOKE ALL ON FUNCTION public.venta_buscar_serie(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.venta_buscar_serie(text, text, text) TO anon, authenticated;


-- ── 3 · venta_guardar con soporte de p_tipo ──────────────────
-- Se borra la firma anterior (16 params) para que no haya sobrecarga ambigua
-- en PostgREST. Como `p_tipo` trae DEFAULT 'venta', clientes viejos siguen
-- funcionando sin cambios.
DROP FUNCTION IF EXISTS public.venta_guardar(
  text, text, text, text, numeric, text, boolean, text, text, text,
  text, boolean, text, text, text, integer
);
DROP FUNCTION IF EXISTS public.venta_guardar(
  text, text, text, text, numeric, text, boolean, text, text, text,
  text, boolean, text, text, text, integer, text
);

CREATE OR REPLACE FUNCTION public.venta_guardar(
  p_store         text,
  p_serie         text,
  p_sku           text    DEFAULT NULL,
  p_desc          text    DEFAULT NULL,
  p_precio        numeric DEFAULT NULL,
  p_vendedor      text    DEFAULT NULL,
  p_seguro        boolean DEFAULT NULL,
  p_fecha         text    DEFAULT NULL,
  p_hora          text    DEFAULT NULL,
  p_foto_url      text    DEFAULT NULL,
  p_captura_id    text    DEFAULT NULL,
  p_de_exhibicion boolean DEFAULT false,
  p_grupo         text    DEFAULT NULL,
  p_token         text    DEFAULT NULL,
  p_quien         text    DEFAULT NULL,
  p_seguro_anios  integer DEFAULT NULL,
  p_tipo          text    DEFAULT 'venta'
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_cuando timestamptz;
  v_d int; v_m int; v_a int; v_h int := 12; v_min int := 0;
  m text[];
  nuevo bigint;
  v_tipo text := lower(trim(coalesce(p_tipo, 'venta')));
  v_exige boolean;
  v_emp   text;
  v_precio numeric;
BEGIN
  -- Quién es lo dice la sesión, no el teléfono (supabase_quien_por_sesion.sql)
  p_quien := public.quien_sesion_(p_store, p_token, p_quien);

  IF NOT public.candado_ok_(p_store, p_token, 'venta_guardar') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin permiso de escritura');
  END IF;

  IF v_tipo NOT IN ('venta', 'devolucion') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'tipo inválido');
  END IF;

  IF v_tipo = 'devolucion' THEN
    SELECT coalesce(t.exige_pin, false) INTO v_exige
      FROM public.tiendas t WHERE t.store_id = p_store;
    v_emp := public.sesion_empno_(p_store, p_token);
    IF coalesce(v_exige, false)
       AND NOT public.es_gerencia_(p_store, p_token)
       AND NOT public.puede_gestionar_(p_store, coalesce(v_emp, '')) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'solo gerencia puede registrar devoluciones');
    END IF;
  END IF;

  IF coalesce(trim(p_serie), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin serie');
  END IF;

  m := regexp_match(coalesce(p_fecha, ''), '^\s*(\d{1,2})/(\d{1,2})/(\d{4})\s*$');
  IF m IS NOT NULL THEN
    v_d := m[1]::int; v_m := m[2]::int; v_a := m[3]::int;
    m := regexp_match(coalesce(p_hora, ''), '^\s*(\d{1,2}):(\d{2})\s*([ap])');
    IF m IS NOT NULL THEN
      v_h := m[1]::int; v_min := m[2]::int;
      IF lower(m[3]) = 'p' AND v_h < 12 THEN v_h := v_h + 12; END IF;
      IF lower(m[3]) = 'a' AND v_h = 12 THEN v_h := 0; END IF;
    END IF;
    v_cuando := make_timestamp(v_a, v_m, v_d, v_h, v_min, 0) AT TIME ZONE 'America/Mexico_City';
  ELSE
    v_cuando := now();
  END IF;

  -- El precio se guarda positivo; el signo lo determina `tipo = 'devolucion'`.
  v_precio := CASE WHEN p_precio IS NULL THEN NULL ELSE abs(p_precio) END;

  INSERT INTO public.ventas
    (store_id, vendida_en, serie, sku, descripcion, precio, vendedor, con_seguro,
     foto_url, captura_id, de_exhibicion, grupo, capturado_por, seguro_anios, tipo)
  VALUES (
    p_store, v_cuando, trim(p_serie),
    nullif(trim(coalesce(p_sku, '')), ''),
    nullif(trim(coalesce(p_desc, '')), ''),
    v_precio,
    coalesce(nullif(trim(coalesce(p_vendedor, '')), ''), '(sin nombre)'),
    p_seguro,
    nullif(trim(coalesce(p_foto_url, '')), ''),
    nullif(trim(coalesce(p_captura_id, '')), ''),
    CASE WHEN v_tipo = 'devolucion' THEN false ELSE coalesce(p_de_exhibicion, false) END,
    CASE WHEN v_tipo = 'devolucion' THEN NULL  ELSE nullif(trim(coalesce(p_grupo, '')), '') END,
    nullif(trim(coalesce(p_quien, '')), ''),
    CASE WHEN p_seguro AND p_seguro_anios IN (1, 2) THEN p_seguro_anios END,
    v_tipo
  )
  ON CONFLICT (store_id, serie, dia_venta, tipo) DO NOTHING
  RETURNING id INTO nuevo;

  IF nuevo IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'duplicada', true);
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', nuevo, 'tipo', v_tipo);
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'error', SQLSTATE || ': ' || left(SQLERRM, 140));
END $fn$;

REVOKE ALL ON FUNCTION public.venta_guardar(
  text, text, text, text, numeric, text, boolean, text, text, text,
  text, boolean, text, text, text, integer, text
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.venta_guardar(
  text, text, text, text, numeric, text, boolean, text, text, text,
  text, boolean, text, text, text, integer, text
) TO anon, authenticated;


-- ── 4 · Inventario vivo y cortes: devolución regresa +1 a bodega ──
CREATE OR REPLACE FUNCTION public.corte_tomar_(
  p_store text,
  p_tipo  text,
  p_sku   text
) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $fn$
  SELECT coalesce(sum(CASE WHEN v.tipo = 'devolucion' THEN -1 ELSE 1 END), 0)::int
    FROM public.ventas v
   WHERE v.store_id = p_store AND v.sku = p_sku
     AND v.de_exhibicion = (p_tipo = 'exhibicion')
     AND NOT EXISTS (SELECT 1 FROM public.apartados a WHERE a.venta_id = v.id);
$fn$;

REVOKE ALL ON FUNCTION public.corte_tomar_(text, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.inventario_vivo_filas_(p_store text)
RETURNS TABLE(
  sku         text,
  descripcion text,
  precio      numeric,
  onhand      integer,
  vendido     integer,
  stock       integer,
  exhibicion  integer,
  exh_vendida integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $fn$
  WITH bodega AS (
    SELECT v.sku,
           coalesce(sum(CASE WHEN v.tipo = 'devolucion' THEN -1 ELSE 1 END), 0)::int AS total
    FROM public.ventas v
    WHERE v.store_id = p_store AND v.sku IS NOT NULL AND v.sku <> ''
      AND NOT v.de_exhibicion
      AND NOT EXISTS (SELECT 1 FROM public.apartados a WHERE a.venta_id = v.id)
    GROUP BY v.sku
  ),
  aparador AS (
    SELECT v.sku,
           coalesce(sum(CASE WHEN v.tipo = 'devolucion' THEN -1 ELSE 1 END), 0)::int AS total
    FROM public.ventas v
    WHERE v.store_id = p_store AND v.sku IS NOT NULL AND v.sku <> ''
      AND v.de_exhibicion
      AND NOT EXISTS (SELECT 1 FROM public.apartados a WHERE a.venta_id = v.id)
    GROUP BY v.sku
  ),
  base AS (
    SELECT
      c.sku, c.descripcion, c.precio,
      coalesce(i.onhand, 0)     AS onhand,
      coalesce(i.exhibicion, 0) AS exhibicion,
      (e.sku IS NOT NULL)       AS es_eol,
      -- Delta neto desde el último corte de On Hand: positivo = vendido,
      -- negativo = regresaron piezas por devolución (suben el stock del día).
      (coalesce(b.total, 0) - coalesce(co.vendidas, 0))::int AS delta_bodega,
      greatest(0, coalesce(a.total, 0) - coalesce(ce.vendidas, 0))::int AS exh_marcada
    FROM public.catalogo c
    LEFT JOIN public.inventario i ON i.store_id = c.store_id AND i.sku = c.sku
    LEFT JOIN public.eol e ON e.store_id = c.store_id AND e.sku = c.sku
                          AND NOT e.pausado
    LEFT JOIN bodega   b  ON b.sku  = c.sku
    LEFT JOIN aparador a  ON a.sku  = c.sku
    LEFT JOIN public.inventario_corte co
           ON co.store_id = c.store_id AND co.sku = c.sku AND co.tipo = 'onhand'
    LEFT JOIN public.inventario_corte ce
           ON ce.store_id = c.store_id AND ce.sku = c.sku AND ce.tipo = 'exhibicion'
    WHERE c.store_id = p_store
  )
  SELECT
    sku, descripcion, precio,
    onhand,
    delta_bodega AS vendido,
    greatest(0, onhand - delta_bodega)::int AS stock,
    exhibicion,
    (exh_marcada
      + CASE WHEN es_eol THEN greatest(0, delta_bodega - onhand) ELSE 0 END)::int AS exh_vendida
  FROM base;
$fn$;

REVOKE ALL ON FUNCTION public.inventario_vivo_filas_(text) FROM PUBLIC, anon, authenticated;


-- ── 5 · ventas_hoy__abierta_: descuenta devoluciones del día ──
-- Conserva la firma exacta para no romper `ventas_hoy` ni `tablero_todo`.
CREATE OR REPLACE FUNCTION public.ventas_hoy__abierta_(p_store text)
RETURNS TABLE(
  vendedor   text,
  con_seguro bigint,
  sin_seguro bigint,
  seguros    jsonb,
  venta      numeric,
  sin_precio bigint
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $fn$
  WITH hoy AS (
    SELECT v.vendedor, v.con_seguro, v.sku, v.seguro_anios, v.precio, v.tipo
    FROM public.ventas v
    WHERE v.store_id = p_store
      AND v.con_seguro IS NOT NULL
      AND (v.vendida_en AT TIME ZONE 'America/Mexico_City')::date
          = (now() AT TIME ZONE 'America/Mexico_City')::date
      AND NOT EXISTS (SELECT 1 FROM public.apartados a WHERE a.venta_id = v.id)

    UNION ALL

    SELECT a.vendedor, a.con_seguro, a.sku, a.seguro_anios, a.precio, 'venta'::text AS tipo
    FROM public.apartados a
    WHERE a.store_id = p_store
      AND a.estatus <> 'Cancelado'
      AND a.vendedor IS NOT NULL
      AND (a.creado_en AT TIME ZONE 'America/Mexico_City')::date
          = (now() AT TIME ZONE 'America/Mexico_City')::date
  )
  SELECT h.vendedor,
         coalesce(sum(CASE WHEN h.tipo = 'devolucion' THEN -1 ELSE 1 END) FILTER (WHERE h.con_seguro), 0)::bigint AS con_seguro,
         coalesce(sum(CASE WHEN h.tipo = 'devolucion' THEN -1 ELSE 1 END) FILTER (WHERE NOT h.con_seguro), 0)::bigint AS sin_seguro,
         coalesce(
           jsonb_agg(
             CASE WHEN h.tipo = 'devolucion'
                  THEN jsonb_build_object('sku', h.sku, 'anios', h.seguro_anios, 'signo', -1)
                  ELSE jsonb_build_object('sku', h.sku, 'anios', h.seguro_anios)
             END
           ) FILTER (WHERE h.con_seguro),
           '[]'::jsonb
         ) AS seguros,
         coalesce(sum(CASE WHEN h.tipo = 'devolucion' THEN -abs(h.precio) ELSE h.precio END) FILTER (WHERE h.precio > 0), 0) AS venta,
         count(*) FILTER (WHERE h.tipo <> 'devolucion' AND (h.precio IS NULL OR h.precio <= 0))::bigint AS sin_precio
  FROM hoy h
  GROUP BY h.vendedor;
$fn$;

REVOKE ALL ON FUNCTION public.ventas_hoy__abierta_(text) FROM PUBLIC, anon, authenticated;


-- ── 6 · ventas_detalle__abierta_ y ventas_detalle: agrega `tipo` al final ──
DROP FUNCTION IF EXISTS public.ventas_detalle(text, date, text);
DROP FUNCTION IF EXISTS public.ventas_detalle__abierta_(text, date);

CREATE OR REPLACE FUNCTION public.ventas_detalle__abierta_(
  p_store text,
  p_fecha date DEFAULT NULL
) RETURNS TABLE(
  serie         text,
  sku           text,
  descripcion   text,
  precio        numeric,
  vendedor      text,
  con_seguro    boolean,
  vendida_en    timestamp with time zone,
  captura_id    text,
  tiene_foto    boolean,
  entrega       text,
  cobrado_en    timestamp with time zone,
  clase         text,
  venta_num     integer,
  capturado_por text,
  seguro_anios  smallint,
  tipo          text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $fn$
  WITH dia AS (
    SELECT coalesce(p_fecha, (now() AT TIME ZONE 'America/Mexico_City')::date) AS d
  ),
  todo AS (
    SELECT v.serie, v.sku, v.descripcion, v.precio, v.vendedor, v.con_seguro,
           v.vendida_en, v.captura_id,
           EXISTS (SELECT 1 FROM public.venta_fotos f
                    WHERE f.store_id = v.store_id AND f.captura_id = v.captura_id) AS tiene_foto,
           (SELECT a.tipo      FROM public.apartados a WHERE a.venta_id = v.id LIMIT 1) AS entrega,
           (SELECT a.creado_en FROM public.apartados a WHERE a.venta_id = v.id LIMIT 1) AS cobrado_en,
           CASE
             WHEN v.tipo = 'devolucion' THEN 'devolucion'
             WHEN EXISTS (SELECT 1 FROM public.apartados a WHERE a.venta_id = v.id) THEN 'entrega'
             ELSE 'venta'
           END AS clase,
           coalesce(v.grupo, 'v' || v.id::text) AS g,
           v.capturado_por, v.seguro_anios, v.tipo
    FROM public.ventas v
    CROSS JOIN dia
    WHERE v.store_id = p_store
      AND (v.vendida_en AT TIME ZONE 'America/Mexico_City')::date = dia.d

    UNION ALL

    SELECT a.serie, a.sku, coalesce(c.descripcion, a.color), a.precio, a.vendedor,
           a.con_seguro, a.creado_en, NULL::text, false, a.tipo, a.creado_en, 'cobro',
           'a' || a.id::text, NULL::text, a.seguro_anios, 'venta'::text
    FROM public.apartados a
    LEFT JOIN public.catalogo c ON c.store_id = a.store_id AND c.sku = a.sku
    CROSS JOIN dia
    WHERE a.store_id = p_store
      AND a.estatus <> 'Cancelado'
      AND (a.creado_en AT TIME ZONE 'America/Mexico_City')::date = dia.d
  ),
  orden AS (
    SELECT g, min(vendida_en) AS ini FROM todo GROUP BY g
  )
  SELECT t.serie, t.sku, t.descripcion, t.precio, t.vendedor, t.con_seguro,
         t.vendida_en, t.captura_id, t.tiene_foto, t.entrega, t.cobrado_en, t.clase,
         dense_rank() OVER (ORDER BY o.ini, o.g)::int,
         t.capturado_por, t.seguro_anios, t.tipo
  FROM todo t
  JOIN orden o ON o.g = t.g
  ORDER BY o.ini, o.g, t.vendida_en;
$fn$;

REVOKE ALL ON FUNCTION public.ventas_detalle__abierta_(text, date) FROM PUBLIC, anon, authenticated;

-- La puerta `ventas_detalle` se arma desde `ventas_detalle__abierta_` (mismo patrón
-- que `supabase_lecturas_con_llave.sql`), así conserva candado y columnas exactas.
DO $do$
DECLARE
  v_fn    text := 'ventas_detalle';
  v_oid   oid;
  v_args  text;
  v_ident text;
  v_res   text;
BEGIN
  SELECT p.oid INTO v_oid
    FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = v_fn || '__abierta_';
  v_args  := pg_get_function_arguments(v_oid);
  v_ident := pg_get_function_identity_arguments(v_oid);
  v_res   := pg_get_function_result(v_oid);

  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.%I(%s, p_token text DEFAULT NULL) RETURNS %s '
    'LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS %L',
    v_fn, v_args, v_res,
    'BEGIN IF NOT public.candado_ok_(p_store, p_token, ''ventas_detalle'') THEN RETURN; END IF; '
    'RETURN QUERY SELECT * FROM public.ventas_detalle__abierta_(p_store, p_fecha); END'
  );
  EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s, text) FROM PUBLIC', v_fn, v_ident);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s, text) TO anon, authenticated', v_fn, v_ident);
END $do$;


-- ── 7 · venta_editar: respeta signo del corte si se cambia SKU de una devolución ──
CREATE OR REPLACE FUNCTION public.venta_editar(
  p_store        text,
  p_token        text,
  p_captura_id   text,
  p_serie        text,
  p_sku          text,
  p_desc         text,
  p_precio       numeric,
  p_vendedor     text,
  p_seguro       boolean,
  p_fecha        date,
  p_quien        text    DEFAULT NULL,
  p_seguro_anios integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v       public.ventas%ROWTYPE;
  antes   jsonb;
  despues jsonb;
  v_hora  time;
  v_emp   text;
  v_exige boolean;
  v_delta int;
BEGIN
  p_quien := public.quien_sesion_(p_store, p_token, p_quien);
  IF NOT public.escritura_ok_(p_store, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_autorizado');
  END IF;

  SELECT coalesce(t.exige_pin, false) INTO v_exige
    FROM public.tiendas t WHERE t.store_id = p_store;
  v_emp := public.sesion_empno_(p_store, p_token);

  IF coalesce(v_exige, false) THEN
    IF NOT public.es_gerencia_(p_store, p_token)
       AND NOT public.puede_gestionar_(p_store, coalesce(v_emp, '')) THEN
      RETURN jsonb_build_object('ok', false,
        'error', 'solo el gerente o el subgerente pueden corregir una venta');
    END IF;
  ELSE
    IF coalesce(trim(v_emp), '') <> ''
       AND NOT public.puede_gestionar_(p_store, trim(v_emp)) THEN
      RETURN jsonb_build_object('ok', false,
        'error', 'solo el gerente o el subgerente pueden corregir una venta');
    END IF;
  END IF;

  IF coalesce(trim(p_captura_id), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin id');
  END IF;
  IF coalesce(trim(p_serie), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'la serie no puede quedar vacía');
  END IF;

  SELECT * INTO v FROM public.ventas
   WHERE store_id = p_store AND captura_id = trim(p_captura_id);

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false,
      'error', 'esa venta todavía no ha llegado a la nube: espera a que suba y vuelve a intentarlo');
  END IF;

  IF EXISTS (SELECT 1 FROM public.apartados a WHERE a.venta_id = v.id) THEN
    RETURN jsonb_build_object('ok', false,
      'error', 'esa venta es la entrega de un apartado: corrígela desde Preventa');
  END IF;

  antes := jsonb_build_object(
    'serie', v.serie, 'sku', v.sku, 'descripcion', v.descripcion,
    'precio', v.precio, 'vendedor', v.vendedor, 'con_seguro', v.con_seguro,
    'seguro_anios', v.seguro_anios, 'dia_venta', v.dia_venta, 'tipo', v.tipo
  );

  v_delta := CASE WHEN v.tipo = 'devolucion' THEN -1 ELSE 1 END;
  IF trim(coalesce(p_sku, '')) IS DISTINCT FROM coalesce(v.sku, '') THEN
    UPDATE public.inventario_corte
       SET vendidas = vendidas - v_delta
     WHERE store_id = p_store AND sku = v.sku
       AND v.vendida_en < tomado_en;

    UPDATE public.inventario_corte
       SET vendidas = vendidas + v_delta
     WHERE store_id = p_store AND sku = trim(p_sku)
       AND v.vendida_en < tomado_en;
  END IF;

  v_hora := (v.vendida_en AT TIME ZONE 'America/Mexico_City')::time;

  BEGIN
    UPDATE public.ventas
       SET serie        = trim(p_serie),
           sku          = trim(coalesce(p_sku, sku)),
           descripcion  = nullif(trim(coalesce(p_desc, '')), ''),
           precio       = CASE WHEN p_precio IS NULL THEN NULL ELSE abs(p_precio) END,
           vendedor     = coalesce(nullif(trim(coalesce(p_vendedor, '')), ''), vendedor),
           con_seguro   = p_seguro,
           seguro_anios = CASE WHEN p_seguro THEN coalesce(CASE WHEN p_seguro_anios IN (1, 2) THEN p_seguro_anios END, seguro_anios) END,
           vendida_en   = CASE
                            WHEN p_fecha IS NULL OR p_fecha = v.dia_venta THEN vendida_en
                            ELSE ((p_fecha + v_hora) AT TIME ZONE 'America/Mexico_City')
                          END
     WHERE id = v.id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false,
      'error', 'ya hay otro registro con esa serie ese mismo día');
  END;

  SELECT * INTO v FROM public.ventas WHERE id = v.id;
  despues := jsonb_build_object(
    'serie', v.serie, 'sku', v.sku, 'descripcion', v.descripcion,
    'precio', v.precio, 'vendedor', v.vendedor, 'con_seguro', v.con_seguro,
    'seguro_anios', v.seguro_anios, 'dia_venta', v.dia_venta, 'tipo', v.tipo
  );

  INSERT INTO public.ventas_ediciones
    (store_id, venta_id, captura_id, quien, antes, despues)
  VALUES (p_store, v.id, trim(p_captura_id), nullif(trim(coalesce(p_quien, '')), ''),
          antes, despues);

  RETURN jsonb_build_object('ok', true, 'antes', antes, 'despues', despues,
                            'cambio_sku', (antes->>'sku') IS DISTINCT FROM (despues->>'sku'));
END $fn$;

REVOKE ALL ON FUNCTION public.venta_editar(
  text, text, text, text, text, text, numeric, text, boolean, date, text, integer
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.venta_editar(
  text, text, text, text, text, text, numeric, text, boolean, date, text, integer
) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ── Comprobación final (esperado: true · true · 1 · 1 · true) ──
SELECT
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'ventas' AND column_name = 'tipo') AS col_tipo,
  EXISTS (SELECT 1 FROM pg_constraint
           WHERE conrelid = 'public.ventas'::regclass AND conname = 'ventas_serie_tipo_por_dia') AS candado_nuevo,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'venta_guardar') AS venta_guardar_una,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'venta_buscar_serie') AS buscar_serie_una,
  EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = 'ventas_detalle'
             AND pg_get_function_result(p.oid) LIKE '%tipo text%') AS detalle_con_tipo;
