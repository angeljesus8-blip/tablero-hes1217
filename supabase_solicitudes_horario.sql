-- ============================================================
--  SOLICITUDES DE CAMBIO DE HORARIO — HES 1217 (27-dic-2026)
-- ============================================================
--  Permite que cualquier integrante del equipo con sesión de PIN pida un
--  cambio de horario (turno, descanso, permiso o intercambio con compañero)
--  y que gerencia (gerente y subgerente) lo vea, apruebe o rechace en la app.
--
--  Seguridad y gobernanza:
--    · La tabla tiene RLS activada y cero permisos directos para anon y
--      authenticated: todo pasa por las 5 funciones de abajo.
--    · Quien pide la solicitud se identifica SIEMPRE desde su sesión de PIN
--      (`sesion_empno_`), nunca por un número que mande el teléfono.
--    · Quien ve todas y aprueba/rechaza pasa por `es_gerencia_` (gerente y
--      subgerente, por PIN o por correo ligado).
--    · Aprobar NO mueve celdas del horario solas: gerencia aplica el cambio
--      con «✏️ Cambiar días» (que revisa cobertura) o al generar la semana.
--    · Si OneSignal está configurado (`avisar_a_`), manda aviso push a
--      gerencia al crear y al solicitante al resolver (sin fallar si no hay).
--
--  Requiere: supabase_pin_diario.sql (`sesion_empno_`, `es_gerencia_`) y
--  supabase_avisos_horario.sql (`avisar_a_`). Es idempotente.
-- ============================================================


-- ── 1 · La tabla ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.solicitudes_horario (
  id             bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  store_id       text        NOT NULL REFERENCES public.tiendas(store_id) ON DELETE CASCADE,
  empno          text        NOT NULL CHECK (btrim(empno) <> ''),
  fecha          date        NOT NULL,
  tipo           text        NOT NULL CHECK (tipo IN ('turno', 'descanso', 'permiso', 'intercambio')),
  detalle        text        NOT NULL CHECK (char_length(btrim(detalle)) BETWEEN 1 AND 300),
  estado         text        NOT NULL DEFAULT 'pendiente'
                             CHECK (estado IN ('pendiente', 'aprobada', 'rechazada', 'cancelada')),
  creada_en      timestamptz NOT NULL DEFAULT now(),
  resuelta_en    timestamptz,
  resuelta_por   text,
  nota_gerencia  text        CHECK (nota_gerencia IS NULL OR char_length(nota_gerencia) <= 300)
);

CREATE INDEX IF NOT EXISTS solicitudes_horario_tienda_estado_fecha
  ON public.solicitudes_horario (store_id, estado, fecha, creada_en DESC);

CREATE INDEX IF NOT EXISTS solicitudes_horario_tienda_empno
  ON public.solicitudes_horario (store_id, empno, creada_en DESC);

ALTER TABLE public.solicitudes_horario ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.solicitudes_horario FROM PUBLIC, anon, authenticated;


-- ── 2 · Equipo: ver SOLO sus solicitudes ────────────────────
CREATE OR REPLACE FUNCTION public.solicitudes_horario_mias(
  p_store text,
  p_token text
) RETURNS json
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_emp text := public.sesion_empno_(p_store, p_token);
  v_res json;
BEGIN
  IF v_emp IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT coalesce(json_agg(q.obj), '[]'::json) INTO v_res
    FROM (
      SELECT json_build_object(
               'id',                  s.id,
               'fecha',               s.fecha,
               'tipo',                s.tipo,
               'detalle',             s.detalle,
               'estado',              s.estado,
               'creada_en',           s.creada_en,
               'resuelta_en',         s.resuelta_en,
               'nota_gerencia',       s.nota_gerencia,
               'resuelta_por_nombre', coalesce(
                                        split_part(btrim(er.nombre), ' ', 1),
                                        CASE WHEN s.resuelta_por IS NOT NULL THEN 'Gerencia' END
                                      )
             ) AS obj
        FROM public.solicitudes_horario s
        LEFT JOIN public.empleados er
          ON er.store_id = s.store_id AND er.empno = s.resuelta_por
       WHERE s.store_id = p_store
         AND s.empno    = v_emp
         AND (s.estado = 'pendiente' OR s.creada_en >= now() - interval '60 days')
       ORDER BY CASE WHEN s.estado = 'pendiente' THEN 0 ELSE 1 END,
                s.creada_en DESC
       LIMIT 30
    ) q;

  RETURN v_res;
END $fn$;


-- ── 3 · Equipo: crear solicitud (y avisar a gerencia) ───────
CREATE OR REPLACE FUNCTION public.solicitud_horario_crear(
  p_store   text,
  p_token   text,
  p_fecha   date,
  p_tipo    text,
  p_detalle text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_emp      text := public.sesion_empno_(p_store, p_token);
  v_hoy      date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_det      text := btrim(coalesce(p_detalle, ''));
  v_pend     int;
  v_id       bigint;
  v_nom      text;
  v_gers     text[];
  v_tipo_txt text;
BEGIN
  IF v_emp IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_sesion');
  END IF;
  IF public.es_gerente_(p_store, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'gerente_no_solicita');
  END IF;
  IF p_fecha IS NULL OR p_fecha < v_hoy OR p_fecha > v_hoy + 60 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fecha_invalida');
  END IF;
  IF coalesce(p_tipo, '') NOT IN ('turno', 'descanso', 'permiso', 'intercambio') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'tipo_invalido');
  END IF;
  IF char_length(v_det) < 1 OR char_length(v_det) > 300 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'detalle_invalido');
  END IF;

  SELECT count(*) INTO v_pend
    FROM public.solicitudes_horario s
   WHERE s.store_id = p_store AND s.empno = v_emp AND s.estado = 'pendiente';
  IF v_pend >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'limite_pendientes');
  END IF;

  INSERT INTO public.solicitudes_horario (store_id, empno, fecha, tipo, detalle)
  VALUES (p_store, v_emp, p_fecha, p_tipo, v_det)
  RETURNING id INTO v_id;

  -- Aviso push a gerente y subgerente (sin fallar si OneSignal no responde)
  SELECT split_part(btrim(coalesce(e.nombre, 'Equipo')), ' ', 1) INTO v_nom
    FROM public.empleados e
   WHERE e.store_id = p_store AND e.empno = v_emp
   LIMIT 1;

  SELECT array_agg(e.empno) INTO v_gers
    FROM public.empleados e
   WHERE e.store_id = p_store
     AND e.activo   = true
     AND e.admin    = true
     AND e.empno   <> v_emp;

  IF coalesce(array_length(v_gers, 1), 0) > 0 THEN
    v_tipo_txt := CASE p_tipo
      WHEN 'turno'       THEN 'cambio de turno'
      WHEN 'descanso'    THEN 'cambio de descanso'
      WHEN 'permiso'     THEN 'permiso'
      WHEN 'intercambio' THEN 'intercambio con compañero'
      ELSE p_tipo
    END;
    BEGIN
      PERFORM public.avisar_a_(
        p_store,
        v_gers,
        coalesce(v_nom, 'Equipo') || ' pidió ' || v_tipo_txt
          || ' para el ' || to_char(p_fecha, 'DD/MM') || ': ' || left(v_det, 100),
        'Solicitud de horario'
      );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $fn$;


-- ── 4 · Equipo: cancelar una solicitud propia pendiente ─────
CREATE OR REPLACE FUNCTION public.solicitud_horario_cancelar(
  p_store text,
  p_token text,
  p_id    bigint
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_emp text := public.sesion_empno_(p_store, p_token);
  v_n   int;
BEGIN
  IF v_emp IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_sesion');
  END IF;

  UPDATE public.solicitudes_horario
     SET estado = 'cancelada'
   WHERE id = p_id
     AND store_id = p_store
     AND empno = v_emp
     AND estado = 'pendiente';

  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_disponible');
  END IF;
  RETURN jsonb_build_object('ok', true);
END $fn$;


-- ── 5 · Gerencia (gerente y subgerente): listar todas ───────
CREATE OR REPLACE FUNCTION public.solicitudes_horario_lista(
  p_store text,
  p_token text DEFAULT NULL
) RETURNS json
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
  SELECT CASE WHEN public.es_gerencia_(p_store, p_token) THEN coalesce((
    SELECT json_agg(q.obj)
      FROM (
        SELECT json_build_object(
                 'id',                  s.id,
                 'empno',               s.empno,
                 'nombre',              coalesce(e.nombre, s.empno),
                 'puesto',              coalesce(e.puesto, ''),
                 'fecha',               s.fecha,
                 'tipo',                s.tipo,
                 'detalle',             s.detalle,
                 'estado',              s.estado,
                 'creada_en',           s.creada_en,
                 'resuelta_en',         s.resuelta_en,
                 'resuelta_por',        s.resuelta_por,
                 'resuelta_por_nombre', coalesce(
                                          split_part(btrim(er.nombre), ' ', 1),
                                          CASE WHEN s.resuelta_por IS NOT NULL THEN 'Gerencia' END
                                        ),
                 'nota_gerencia',       s.nota_gerencia
               ) AS obj
          FROM public.solicitudes_horario s
          LEFT JOIN public.empleados e
            ON e.store_id = s.store_id AND e.empno = s.empno
          LEFT JOIN public.empleados er
            ON er.store_id = s.store_id AND er.empno = s.resuelta_por
         WHERE s.store_id = p_store
           AND (
             s.estado = 'pendiente'
             OR (s.estado IN ('aprobada', 'rechazada') AND s.creada_en >= now() - interval '30 days')
           )
         ORDER BY CASE WHEN s.estado = 'pendiente' THEN 0 ELSE 1 END,
                  s.fecha ASC,
                  s.creada_en DESC
         LIMIT 50
      ) q
  ), '[]'::json) ELSE NULL END;
$$;


-- ── 6 · Gerencia: aprobar o rechazar (y avisar al equipo) ───
CREATE OR REPLACE FUNCTION public.solicitud_horario_resolver(
  p_store  text,
  p_token  text,
  p_id     bigint,
  p_estado text,
  p_nota   text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
  v_por  text;
  v_sol  record;
BEGIN
  IF NOT public.es_gerencia_(p_store, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso');
  END IF;
  IF coalesce(p_estado, '') NOT IN ('aprobada', 'rechazada') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'estado_invalido');
  END IF;
  IF v_nota IS NOT NULL AND char_length(v_nota) > 300 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nota_larga');
  END IF;

  v_por := coalesce(public.quien_llama_(p_store, p_token), 'gerencia');

  SELECT empno, fecha, tipo INTO v_sol
    FROM public.solicitudes_horario
   WHERE id = p_id
     AND store_id = p_store
     AND estado = 'pendiente';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_disponible');
  END IF;

  IF v_sol.empno = v_por THEN
    RETURN jsonb_build_object('ok', false, 'error', 'propia_no_resolvible');
  END IF;

  UPDATE public.solicitudes_horario
     SET estado        = p_estado,
         resuelta_en   = now(),
         resuelta_por  = v_por,
         nota_gerencia = v_nota
   WHERE id = p_id
     AND store_id = p_store
     AND estado = 'pendiente';

  -- Aviso push de vuelta a quien pidió el cambio
  BEGIN
    PERFORM public.avisar_a_(
      p_store,
      ARRAY[v_sol.empno],
      'Tu solicitud del ' || to_char(v_sol.fecha, 'DD/MM') || ' fue ' || p_estado
        || coalesce(': ' || left(v_nota, 100), '.'),
      'Solicitud de horario'
    );
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  RETURN jsonb_build_object('ok', true, 'estado', p_estado);
END $fn$;


-- ── 7 · Permisos ────────────────────────────────────────────
DO $do$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'solicitudes_horario_mias(text, text)',
    'solicitud_horario_crear(text, text, date, text, text)',
    'solicitud_horario_cancelar(text, text, bigint)',
    'solicitudes_horario_lista(text, text)',
    'solicitud_horario_resolver(text, text, bigint, text, text)'
  ] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION public.' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.' || f || ' TO anon, authenticated';
  END LOOP;
END $do$;

NOTIFY pgrst, 'reload schema';

-- COMPROBAR: con una llave falsa nada abre. Esperado: true, true.
SELECT public.solicitudes_horario_lista('1217', 'llave-falsa') IS NULL AS lista_cerrada,
       public.solicitudes_horario_mias('1217', 'llave-falsa')  IS NULL AS mias_cerrada;
