-- ============================================================
--  CALENDARIO Y SOLICITUD DE VACACIONES — HES 1217 (31-dic-2026)
-- ============================================================
--  Permite que el equipo (incluido gerencia) consulte un calendario
--  anual/mensual compartido y solicite sus vacaciones según su saldo
--  y reglas configuradas en Supabase (nunca en el repositorio público).
--
--  Reglas implementadas:
--    · Prioridad por orden de llegada (`creada_en`).
--    · Fechas restringidas editables por gerencia (`vacaciones_bloqueos`).
--    · Cuota anual por empleado (`vacaciones_saldo`): días totales,
--      bloques fijos (ej. {6,6}), días sueltos, máximo de periodos y
--      días mínimos de separación entre periodos propios.
--    · Si otra persona ya tiene aprobadas esas fechas, no se permite
--      encimar; si está pendiente, se guarda con aviso de prioridad.
--
--  Seguridad y gobernanza:
--    · Las 3 tablas tienen RLS activada y cero permisos directos para
--      anon y authenticated: todo pasa por las 5 funciones de abajo.
--    · Quien pide se identifica SIEMPRE desde su sesión de PIN
--      (`sesion_empno_`), nunca por un número que mande el teléfono.
--    · Quien aprueba/rechaza o edita bloqueos pasa por `es_gerencia_`.
--
--  Requiere: supabase_pin_diario.sql (`sesion_empno_`, `es_gerencia_`) y
--  supabase_avisos_horario.sql (`avisar_a_`). Es idempotente.
-- ============================================================


-- ── 1 · Tablas ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.vacaciones_saldo (
  store_id        text        NOT NULL REFERENCES public.tiendas(store_id) ON DELETE CASCADE,
  empno           text        NOT NULL CHECK (btrim(empno) <> ''),
  anio            int         NOT NULL CHECK (anio BETWEEN 2026 AND 2035),
  dias_total      int         NOT NULL CHECK (dias_total BETWEEN 0 AND 60),
  bloques_fijos   int[]       NOT NULL DEFAULT '{}',
  dias_sueltos    int         NOT NULL DEFAULT 0 CHECK (dias_sueltos BETWEEN 0 AND 30),
  max_periodos    int         CHECK (max_periodos IS NULL OR max_periodos BETWEEN 1 AND 20),
  min_separacion  int         NOT NULL DEFAULT 0 CHECK (min_separacion BETWEEN 0 AND 30),
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, empno, anio)
);

CREATE TABLE IF NOT EXISTS public.vacaciones_bloqueos (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  store_id      text        NOT NULL REFERENCES public.tiendas(store_id) ON DELETE CASCADE,
  anio          int         NOT NULL CHECK (anio BETWEEN 2026 AND 2035),
  nombre        text        NOT NULL CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 80),
  fecha_inicio  date        NOT NULL,
  fecha_fin     date        NOT NULL,
  tentativo     boolean     NOT NULL DEFAULT false,
  activo        boolean     NOT NULL DEFAULT true,
  creado_en     timestamptz NOT NULL DEFAULT now(),
  CHECK (fecha_fin >= fecha_inicio)
);

CREATE INDEX IF NOT EXISTS vacaciones_bloqueos_tienda_anio
  ON public.vacaciones_bloqueos (store_id, anio, fecha_inicio);

CREATE TABLE IF NOT EXISTS public.vacaciones_solicitudes (
  id             bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  store_id       text        NOT NULL REFERENCES public.tiendas(store_id) ON DELETE CASCADE,
  empno          text        NOT NULL CHECK (btrim(empno) <> ''),
  anio           int         NOT NULL CHECK (anio BETWEEN 2026 AND 2035),
  fecha_inicio   date        NOT NULL,
  fecha_fin      date        NOT NULL,
  dias           int         NOT NULL CHECK (dias BETWEEN 1 AND 60),
  tipo_bloque    text        NOT NULL DEFAULT 'libre'
                             CHECK (tipo_bloque IN ('periodo6', 'suelto', 'periodo', 'libre')),
  nota           text        CHECK (nota IS NULL OR char_length(nota) <= 200),
  estado         text        NOT NULL DEFAULT 'pendiente'
                             CHECK (estado IN ('pendiente', 'aprobada', 'rechazada', 'cancelada')),
  creada_en      timestamptz NOT NULL DEFAULT now(),
  resuelta_en    timestamptz,
  resuelta_por   text,
  nota_gerencia  text        CHECK (nota_gerencia IS NULL OR char_length(nota_gerencia) <= 200),
  CHECK (fecha_fin >= fecha_inicio)
);

CREATE INDEX IF NOT EXISTS vacaciones_sol_tienda_anio_estado
  ON public.vacaciones_solicitudes (store_id, anio, estado, creada_en ASC);

CREATE INDEX IF NOT EXISTS vacaciones_sol_tienda_empno
  ON public.vacaciones_solicitudes (store_id, empno, anio, fecha_inicio);

ALTER TABLE public.vacaciones_saldo       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vacaciones_bloqueos    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vacaciones_solicitudes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.vacaciones_saldo       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.vacaciones_bloqueos    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.vacaciones_solicitudes FROM PUBLIC, anon, authenticated;


-- ── 2 · Lectura del calendario, bloqueos y saldos ───────────
CREATE OR REPLACE FUNCTION public.vacaciones_resumen(
  p_store text,
  p_token text,
  p_anio  int DEFAULT 2027
) RETURNS json
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_emp      text := public.sesion_empno_(p_store, p_token);
  v_gerencia boolean := coalesce(public.es_gerencia_(p_store, p_token), false);
  v_anio     int := coalesce(p_anio, 2027);
  v_mi_saldo json;
  v_saldos   json;
  v_bloqueos json;
  v_sols     json;
  v_mias     json;
BEGIN
  IF v_emp IS NULL AND NOT v_gerencia THEN
    RETURN NULL;
  END IF;

  SELECT row_to_json(q) INTO v_mi_saldo
    FROM (
      SELECT s.anio, s.dias_total, s.bloques_fijos, s.dias_sueltos,
             s.max_periodos, s.min_separacion,
             coalesce((
               SELECT sum(v.dias) FROM public.vacaciones_solicitudes v
                WHERE v.store_id = p_store AND v.empno = v_emp
                  AND v.anio = v_anio AND v.estado = 'aprobada'
             ), 0)::int AS dias_aprobados,
             coalesce((
               SELECT sum(v.dias) FROM public.vacaciones_solicitudes v
                WHERE v.store_id = p_store AND v.empno = v_emp
                  AND v.anio = v_anio AND v.estado = 'pendiente'
             ), 0)::int AS dias_pendientes,
             coalesce((
               SELECT count(*) FROM public.vacaciones_solicitudes v
                WHERE v.store_id = p_store AND v.empno = v_emp
                  AND v.anio = v_anio AND v.estado IN ('aprobada', 'pendiente')
                  AND v.tipo_bloque = 'periodo6'
             ), 0)::int AS periodos6_usados,
             coalesce((
               SELECT sum(v.dias) FROM public.vacaciones_solicitudes v
                WHERE v.store_id = p_store AND v.empno = v_emp
                  AND v.anio = v_anio AND v.estado IN ('aprobada', 'pendiente')
                  AND v.tipo_bloque = 'suelto'
             ), 0)::int AS sueltos_usados,
             coalesce((
               SELECT count(*) FROM public.vacaciones_solicitudes v
                WHERE v.store_id = p_store AND v.empno = v_emp
                  AND v.anio = v_anio AND v.estado IN ('aprobada', 'pendiente')
             ), 0)::int AS periodos_usados
        FROM public.vacaciones_saldo s
       WHERE s.store_id = p_store
         AND s.empno    = v_emp
         AND s.anio     = v_anio
    ) q;

  IF v_gerencia THEN
    SELECT coalesce(json_agg(q.obj), '[]'::json) INTO v_saldos
      FROM (
        SELECT json_build_object(
                 'empno',          s.empno,
                 'nombre',         coalesce(split_part(btrim(e.nombre), ' ', 1), s.empno),
                 'dias_total',     s.dias_total,
                 'bloques_fijos',  s.bloques_fijos,
                 'dias_sueltos',   s.dias_sueltos,
                 'max_periodos',   s.max_periodos,
                 'min_separacion', s.min_separacion,
                 'dias_aprobados', coalesce((
                   SELECT sum(v.dias) FROM public.vacaciones_solicitudes v
                    WHERE v.store_id = p_store AND v.empno = s.empno
                      AND v.anio = v_anio AND v.estado = 'aprobada'
                 ), 0)::int,
                 'dias_pendientes', coalesce((
                   SELECT sum(v.dias) FROM public.vacaciones_solicitudes v
                    WHERE v.store_id = p_store AND v.empno = s.empno
                      AND v.anio = v_anio AND v.estado = 'pendiente'
                 ), 0)::int
               ) AS obj
          FROM public.vacaciones_saldo s
          LEFT JOIN public.empleados e
            ON e.store_id = s.store_id AND e.empno = s.empno
         WHERE s.store_id = p_store
           AND s.anio     = v_anio
         ORDER BY coalesce(e.nombre, s.empno)
      ) q;
  ELSE
    v_saldos := '[]'::json;
  END IF;

  SELECT coalesce(json_agg(q.obj), '[]'::json) INTO v_bloqueos
    FROM (
      SELECT json_build_object(
               'id',           b.id,
               'nombre',       b.nombre,
               'fecha_inicio', b.fecha_inicio,
               'fecha_fin',    b.fecha_fin,
               'tentativo',    b.tentativo,
               'activo',       b.activo
             ) AS obj
        FROM public.vacaciones_bloqueos b
       WHERE b.store_id = p_store
         AND b.anio     = v_anio
         AND (v_gerencia OR b.activo = true)
       ORDER BY b.fecha_inicio ASC, b.id ASC
    ) q;

  SELECT coalesce(json_agg(q.obj), '[]'::json) INTO v_sols
    FROM (
      SELECT json_build_object(
               'id',                  v.id,
               'nombre',              coalesce(split_part(btrim(e.nombre), ' ', 1), 'Equipo'),
               'es_mia',              (v_emp IS NOT NULL AND v.empno = v_emp),
               'fecha_inicio',        v.fecha_inicio,
               'fecha_fin',           v.fecha_fin,
               'dias',                v.dias,
               'tipo_bloque',         v.tipo_bloque,
               'nota',                CASE WHEN v_gerencia OR v.empno = v_emp THEN v.nota ELSE NULL END,
               'estado',              v.estado,
               'creada_en',           v.creada_en,
               'resuelta_en',         v.resuelta_en,
               'nota_gerencia',       CASE WHEN v_gerencia OR v.empno = v_emp THEN v.nota_gerencia ELSE NULL END,
               'resuelta_por_nombre', coalesce(
                                        split_part(btrim(er.nombre), ' ', 1),
                                        CASE WHEN v.resuelta_por IS NOT NULL THEN 'Gerencia' END
                                      )
             ) AS obj
        FROM public.vacaciones_solicitudes v
        LEFT JOIN public.empleados e
          ON e.store_id = v.store_id AND e.empno = v.empno
        LEFT JOIN public.empleados er
          ON er.store_id = v.store_id AND er.empno = v.resuelta_por
       WHERE v.store_id = p_store
         AND v.anio     = v_anio
         AND (
               v.estado IN ('pendiente', 'aprobada')
               OR (v_gerencia AND v.creada_en >= now() - interval '90 days')
             )
       ORDER BY v.creada_en ASC, v.id ASC
    ) q;

  IF v_emp IS NOT NULL THEN
    SELECT coalesce(json_agg(q.obj), '[]'::json) INTO v_mias
      FROM (
        SELECT json_build_object(
                 'id',                  v.id,
                 'fecha_inicio',        v.fecha_inicio,
                 'fecha_fin',           v.fecha_fin,
                 'dias',                v.dias,
                 'tipo_bloque',         v.tipo_bloque,
                 'nota',                v.nota,
                 'estado',              v.estado,
                 'creada_en',           v.creada_en,
                 'resuelta_en',         v.resuelta_en,
                 'nota_gerencia',       v.nota_gerencia,
                 'resuelta_por_nombre', coalesce(
                                          split_part(btrim(er.nombre), ' ', 1),
                                          CASE WHEN v.resuelta_por IS NOT NULL THEN 'Gerencia' END
                                        )
               ) AS obj
          FROM public.vacaciones_solicitudes v
          LEFT JOIN public.empleados er
            ON er.store_id = v.store_id AND er.empno = v.resuelta_por
         WHERE v.store_id = p_store
           AND v.empno    = v_emp
           AND v.anio     = v_anio
         ORDER BY v.fecha_inicio ASC, v.creada_en DESC
      ) q;
  ELSE
    v_mias := '[]'::json;
  END IF;

  RETURN json_build_object(
    'anio',            v_anio,
    'es_gerencia',     v_gerencia,
    'tiene_ficha',     (v_emp IS NOT NULL),
    'mi_saldo',        v_mi_saldo,
    'saldos',          v_saldos,
    'bloqueos',        v_bloqueos,
    'solicitudes',     v_sols,
    'mis_solicitudes', v_mias
  );
END $fn$;


-- ── 3 · Solicitar periodo de vacaciones ─────────────────────
CREATE OR REPLACE FUNCTION public.vacaciones_solicitar(
  p_store  text,
  p_token  text,
  p_inicio date,
  p_fin    date,
  p_tipo   text DEFAULT 'libre',
  p_nota   text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_emp         text := public.sesion_empno_(p_store, p_token);
  v_hoy         date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_anio        int;
  v_dias        int;
  v_tipo        text := btrim(coalesce(p_tipo, 'libre'));
  v_nota        text := nullif(btrim(coalesce(p_nota, '')), '');
  v_saldo       public.vacaciones_saldo%ROWTYPE;
  v_usados      int;
  v_p6_usados   int;
  v_suel_usados int;
  v_per_usados  int;
  v_bloq_nom    text;
  v_junto       boolean;
  v_aprob_otro  text;
  v_pend_otro   text;
  v_id          bigint;
  v_nom         text;
  v_gers        text[];
BEGIN
  IF v_emp IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_sesion');
  END IF;

  IF p_inicio IS NULL OR p_fin IS NULL OR p_fin < p_inicio THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fecha_invalida');
  END IF;

  IF p_inicio < v_hoy THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fecha_pasada');
  END IF;

  v_anio := extract(year FROM p_inicio)::int;
  IF extract(year FROM p_fin)::int <> v_anio THEN
    RETURN jsonb_build_object('ok', false, 'error', 'mismo_anio');
  END IF;

  v_dias := (p_fin - p_inicio) + 1;
  IF v_dias > 60 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fecha_invalida');
  END IF;

  IF v_nota IS NOT NULL AND char_length(v_nota) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nota_larga');
  END IF;

  -- Fechas restringidas (Diciembre, Semana Santa, Hot Sale, Back to School, Buen Fin)
  SELECT b.nombre INTO v_bloq_nom
    FROM public.vacaciones_bloqueos b
   WHERE b.store_id = p_store
     AND b.anio     = v_anio
     AND b.activo   = true
     AND p_inicio <= b.fecha_fin
     AND p_fin    >= b.fecha_inicio
   ORDER BY b.fecha_inicio ASC
   LIMIT 1;
  IF v_bloq_nom IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fecha_bloqueada', 'motivo', v_bloq_nom);
  END IF;

  -- Saldo configurado
  SELECT * INTO v_saldo
    FROM public.vacaciones_saldo s
   WHERE s.store_id = p_store
     AND s.empno    = v_emp
     AND s.anio     = v_anio;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_saldo_configurado');
  END IF;

  SELECT coalesce(sum(dias), 0)::int,
         coalesce(sum(CASE WHEN tipo_bloque = 'periodo6' THEN 1 ELSE 0 END), 0)::int,
         coalesce(sum(CASE WHEN tipo_bloque = 'suelto' THEN dias ELSE 0 END), 0)::int,
         count(*)::int
    INTO v_usados, v_p6_usados, v_suel_usados, v_per_usados
    FROM public.vacaciones_solicitudes
   WHERE store_id = p_store
     AND empno    = v_emp
     AND anio     = v_anio
     AND estado IN ('pendiente', 'aprobada');

  IF v_usados + v_dias > v_saldo.dias_total THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_dias_suficientes',
                              'disponibles', greatest(0, v_saldo.dias_total - v_usados));
  END IF;

  -- Validar reglas de bloques fijos / días sueltos
  IF array_length(v_saldo.bloques_fijos, 1) IS NOT NULL THEN
    IF v_tipo = 'periodo6' THEN
      IF v_dias <> 6 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'periodo_debe_ser_6');
      END IF;
      IF v_p6_usados >= array_length(v_saldo.bloques_fijos, 1) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'periodos6_agotados');
      END IF;
    ELSIF v_tipo = 'suelto' THEN
      IF v_saldo.dias_sueltos <= 0 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'sin_dias_sueltos');
      END IF;
      IF v_suel_usados + v_dias > v_saldo.dias_sueltos THEN
        RETURN jsonb_build_object('ok', false, 'error', 'sueltos_agotados',
                                  'disponibles', greatest(0, v_saldo.dias_sueltos - v_suel_usados));
      END IF;
    ELSE
      RETURN jsonb_build_object('ok', false, 'error', 'tipo_bloque_invalido');
    END IF;
  ELSE
    IF v_tipo NOT IN ('periodo', 'libre', 'suelto') THEN
      v_tipo := 'libre';
    END IF;
  END IF;

  -- Validar máximo de periodos
  IF v_saldo.max_periodos IS NOT NULL AND v_per_usados >= v_saldo.max_periodos THEN
    RETURN jsonb_build_object('ok', false, 'error', 'max_periodos_alcanzado',
                              'max_periodos', v_saldo.max_periodos);
  END IF;

  -- No encimar con periodos propios (y respetar separación mínima si aplica)
  SELECT EXISTS (
    SELECT 1 FROM public.vacaciones_solicitudes o
     WHERE o.store_id = p_store
       AND o.empno    = v_emp
       AND o.anio     = v_anio
       AND o.estado IN ('pendiente', 'aprobada')
       AND p_inicio <= (o.fecha_fin + v_saldo.min_separacion)
       AND p_fin    >= (o.fecha_inicio - v_saldo.min_separacion)
  ) INTO v_junto;
  IF v_junto THEN
    IF v_saldo.min_separacion > 0 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'periodos_juntos',
                                'min_separacion', v_saldo.min_separacion);
    ELSE
      RETURN jsonb_build_object('ok', false, 'error', 'empalme_propio');
    END IF;
  END IF;

  -- Prioridad por fecha de solicitud: si otro ya tiene APROBADA esas fechas, bloquear
  SELECT coalesce(split_part(btrim(e.nombre), ' ', 1), 'Otro compañero') INTO v_aprob_otro
    FROM public.vacaciones_solicitudes o
    LEFT JOIN public.empleados e ON e.store_id = o.store_id AND e.empno = o.empno
   WHERE o.store_id = p_store
     AND o.empno   <> v_emp
     AND o.anio     = v_anio
     AND o.estado   = 'aprobada'
     AND p_inicio  <= o.fecha_fin
     AND p_fin     >= o.fecha_inicio
   ORDER BY o.creada_en ASC
   LIMIT 1;
  IF v_aprob_otro IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fecha_ocupada', 'por', v_aprob_otro);
  END IF;

  -- Si otro tiene PENDIENTE esas fechas, permitir enviar pero avisar prioridad
  SELECT coalesce(split_part(btrim(e.nombre), ' ', 1), 'Otro compañero') INTO v_pend_otro
    FROM public.vacaciones_solicitudes o
    LEFT JOIN public.empleados e ON e.store_id = o.store_id AND e.empno = o.empno
   WHERE o.store_id = p_store
     AND o.empno   <> v_emp
     AND o.anio     = v_anio
     AND o.estado   = 'pendiente'
     AND p_inicio  <= o.fecha_fin
     AND p_fin     >= o.fecha_inicio
   ORDER BY o.creada_en ASC
   LIMIT 1;

  INSERT INTO public.vacaciones_solicitudes
    (store_id, empno, anio, fecha_inicio, fecha_fin, dias, tipo_bloque, nota)
  VALUES
    (p_store, v_emp, v_anio, p_inicio, p_fin, v_dias, v_tipo, v_nota)
  RETURNING id INTO v_id;

  -- Aviso push solo a gerente (si OneSignal está configurado)
  BEGIN
    SELECT coalesce(split_part(btrim(nombre), ' ', 1), v_emp) INTO v_nom
      FROM public.empleados
     WHERE store_id = p_store AND empno = v_emp;
    SELECT array_agg(empno) INTO v_gers
      FROM public.empleados
     WHERE store_id = p_store
       AND activo = true
       AND empno <> v_emp
       AND lower(btrim(coalesce(puesto, ''))) LIKE 'gerente%';
    IF v_gers IS NOT NULL AND array_length(v_gers, 1) > 0 THEN
      PERFORM public.avisar_a_(
        p_store,
        v_gers,
        coalesce(v_nom, 'Equipo') || ' pidió ' || v_dias || ' día(s) del ' ||
          to_char(p_inicio, 'DD/MM') || ' al ' || to_char(p_fin, 'DD/MM') || '.',
        'Nueva solicitud de vacaciones',
        'https://angeljesus8-blip.github.io/tablero-hes1217/horarios.html#sol'
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_id,
    'dias', v_dias,
    'prioridad_aviso', (v_pend_otro IS NOT NULL),
    'antes_que_tu', v_pend_otro
  );
END $fn$;


-- ── 4 · Cancelar solicitud propia pendiente ─────────────────
CREATE OR REPLACE FUNCTION public.vacaciones_cancelar(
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
  v_row int;
BEGIN
  IF v_emp IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_sesion');
  END IF;

  UPDATE public.vacaciones_solicitudes
     SET estado = 'cancelada',
         resuelta_en = now(),
         resuelta_por = v_emp
   WHERE id       = p_id
     AND store_id = p_store
     AND empno    = v_emp
     AND estado   = 'pendiente';
  GET DIAGNOSTICS v_row = ROW_COUNT;

  IF v_row = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_disponible');
  END IF;

  RETURN jsonb_build_object('ok', true);
END $fn$;


-- ── 5 · Aprobar / rechazar (gerencia) ───────────────────────
CREATE OR REPLACE FUNCTION public.vacaciones_resolver(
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
  v_gerencia boolean := coalesce(public.es_gerencia_(p_store, p_token), false);
  v_quien    text    := public.sesion_empno_(p_store, p_token);
  v_puesto   text;
  v_es_ger   boolean := false;
  v_sol      public.vacaciones_solicitudes%ROWTYPE;
  v_nota     text := nullif(btrim(coalesce(p_nota, '')), '');
  v_choque   text;
BEGIN
  IF NOT v_gerencia THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso');
  END IF;

  IF p_estado NOT IN ('aprobada', 'rechazada') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'estado_invalido');
  END IF;

  IF v_nota IS NOT NULL AND char_length(v_nota) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nota_larga');
  END IF;

  SELECT * INTO v_sol
    FROM public.vacaciones_solicitudes
   WHERE id = p_id AND store_id = p_store;
  IF NOT FOUND OR v_sol.estado <> 'pendiente' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_disponible');
  END IF;

  -- El gerente dueño/principal puede resolver la suya; un subgerente no.
  IF v_quien IS NULL THEN
    v_es_ger := true;
  ELSE
    SELECT lower(btrim(coalesce(puesto, ''))) INTO v_puesto
      FROM public.empleados
     WHERE store_id = p_store AND empno = v_quien;
    v_es_ger := (v_puesto LIKE 'gerente%');
  END IF;

  IF v_quien IS NOT NULL AND v_sol.empno = v_quien AND NOT v_es_ger THEN
    RETURN jsonb_build_object('ok', false, 'error', 'propia_no_resolvible');
  END IF;

  IF p_estado = 'aprobada' THEN
    SELECT coalesce(split_part(btrim(e.nombre), ' ', 1), 'Otro compañero') INTO v_choque
      FROM public.vacaciones_solicitudes o
      LEFT JOIN public.empleados e ON e.store_id = o.store_id AND e.empno = o.empno
     WHERE o.store_id = p_store
       AND o.id      <> v_sol.id
       AND o.anio     = v_sol.anio
       AND o.estado   = 'aprobada'
       AND v_sol.fecha_inicio <= o.fecha_fin
       AND v_sol.fecha_fin    >= o.fecha_inicio
     ORDER BY o.creada_en ASC
     LIMIT 1;
    IF v_choque IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'fecha_ocupada', 'por', v_choque);
    END IF;
  END IF;

  UPDATE public.vacaciones_solicitudes
     SET estado        = p_estado,
         resuelta_en   = now(),
         resuelta_por  = v_quien,
         nota_gerencia = v_nota
   WHERE id = p_id AND store_id = p_store;

  BEGIN
    PERFORM public.avisar_a_(
      p_store,
      ARRAY[v_sol.empno],
      'Del ' || to_char(v_sol.fecha_inicio, 'DD/MM') || ' al ' || to_char(v_sol.fecha_fin, 'DD/MM') ||
        coalesce(': ' || v_nota, '.'),
      CASE WHEN p_estado = 'aprobada' THEN 'Vacaciones aprobadas' ELSE 'Vacaciones rechazadas' END,
      'https://angeljesus8-blip.github.io/tablero-hes1217/horarios.html#sol'
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object('ok', true);
END $fn$;


-- ── 6 · Editar fechas restringidas (gerencia) ───────────────
CREATE OR REPLACE FUNCTION public.vacaciones_bloqueo_guardar(
  p_store     text,
  p_token     text,
  p_id        bigint,
  p_anio      int,
  p_nombre    text,
  p_inicio    date,
  p_fin       date,
  p_tentativo boolean DEFAULT false,
  p_activo    boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_gerencia boolean := coalesce(public.es_gerencia_(p_store, p_token), false);
  v_nom      text := btrim(coalesce(p_nombre, ''));
  v_id       bigint;
BEGIN
  IF NOT v_gerencia THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso');
  END IF;

  IF v_nom = '' OR char_length(v_nom) > 80 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nombre_invalido');
  END IF;

  IF p_inicio IS NULL OR p_fin IS NULL OR p_fin < p_inicio THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fecha_invalida');
  END IF;

  IF p_id IS NOT NULL THEN
    UPDATE public.vacaciones_bloqueos
       SET anio         = coalesce(p_anio, anio),
           nombre       = v_nom,
           fecha_inicio = p_inicio,
           fecha_fin    = p_fin,
           tentativo    = coalesce(p_tentativo, false),
           activo       = coalesce(p_activo, true)
     WHERE id = p_id AND store_id = p_store
     RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'no_disponible');
    END IF;
  ELSE
    INSERT INTO public.vacaciones_bloqueos (store_id, anio, nombre, fecha_inicio, fecha_fin, tentativo, activo)
    VALUES (p_store, coalesce(p_anio, extract(year FROM p_inicio)::int), v_nom, p_inicio, p_fin, coalesce(p_tentativo, false), coalesce(p_activo, true))
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $fn$;


-- ── 6b · Anular / liberar días de una aprobada (solo gerente) ─
CREATE OR REPLACE FUNCTION public.vacaciones_anular(
  p_store text,
  p_token text,
  p_id    bigint,
  p_nota  text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_es_ger boolean := coalesce(public.es_gerente_(p_store, p_token), false);
  v_quien  text    := public.sesion_empno_(p_store, p_token);
  v_sol    public.vacaciones_solicitudes%ROWTYPE;
  v_nota   text := nullif(btrim(coalesce(p_nota, '')), '');
BEGIN
  IF NOT v_es_ger THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso');
  END IF;

  IF v_nota IS NOT NULL AND char_length(v_nota) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nota_larga');
  END IF;

  SELECT * INTO v_sol
    FROM public.vacaciones_solicitudes
   WHERE id = p_id AND store_id = p_store;
  IF NOT FOUND OR v_sol.estado <> 'aprobada' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_disponible');
  END IF;

  UPDATE public.vacaciones_solicitudes
     SET estado        = 'cancelada',
         resuelta_en   = now(),
         resuelta_por  = v_quien,
         nota_gerencia = coalesce(v_nota, nota_gerencia)
   WHERE id = p_id AND store_id = p_store;

  BEGIN
    PERFORM public.avisar_a_(
      p_store,
      ARRAY[v_sol.empno],
      'Se cancelaron tus vacaciones del ' || to_char(v_sol.fecha_inicio, 'DD/MM') ||
        ' al ' || to_char(v_sol.fecha_fin, 'DD/MM') || ' y se liberaron ' || v_sol.dias || ' día(s)' ||
        coalesce(': ' || v_nota, '.'),
      'Vacaciones canceladas',
      'https://angeljesus8-blip.github.io/tablero-hes1217/horarios.html#sol'
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object('ok', true);
END $fn$;


-- ── 6c · Cambiar fechas de una aprobada (solo gerente) ──────
CREATE OR REPLACE FUNCTION public.vacaciones_modificar(
  p_store  text,
  p_token  text,
  p_id     bigint,
  p_inicio date,
  p_fin    date,
  p_nota   text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $fn$
DECLARE
  v_es_ger      boolean := coalesce(public.es_gerente_(p_store, p_token), false);
  v_quien       text    := public.sesion_empno_(p_store, p_token);
  v_sol         public.vacaciones_solicitudes%ROWTYPE;
  v_saldo       public.vacaciones_saldo%ROWTYPE;
  v_anio        int;
  v_dias        int;
  v_nota        text := nullif(btrim(coalesce(p_nota, '')), '');
  v_bloq_nom    text;
  v_usados      int;
  v_suel_usados int;
  v_junto       boolean;
  v_choque      text;
BEGIN
  IF NOT v_es_ger THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_permiso');
  END IF;

  IF p_inicio IS NULL OR p_fin IS NULL OR p_fin < p_inicio THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fecha_invalida');
  END IF;

  IF v_nota IS NOT NULL AND char_length(v_nota) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nota_larga');
  END IF;

  SELECT * INTO v_sol
    FROM public.vacaciones_solicitudes
   WHERE id = p_id AND store_id = p_store;
  IF NOT FOUND OR v_sol.estado <> 'aprobada' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_disponible');
  END IF;

  v_anio := extract(year FROM p_inicio)::int;
  IF extract(year FROM p_fin)::int <> v_anio THEN
    RETURN jsonb_build_object('ok', false, 'error', 'mismo_anio');
  END IF;

  v_dias := (p_fin - p_inicio) + 1;
  IF v_dias > 60 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fecha_invalida');
  END IF;

  -- Fechas restringidas
  SELECT b.nombre INTO v_bloq_nom
    FROM public.vacaciones_bloqueos b
   WHERE b.store_id = p_store
     AND b.anio     = v_anio
     AND b.activo   = true
     AND p_inicio <= b.fecha_fin
     AND p_fin    >= b.fecha_inicio
   ORDER BY b.fecha_inicio ASC
   LIMIT 1;
  IF v_bloq_nom IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fecha_bloqueada', 'motivo', v_bloq_nom);
  END IF;

  -- Revalidar saldo y reglas del empleado (excluyendo esta misma solicitud)
  SELECT * INTO v_saldo
    FROM public.vacaciones_saldo s
   WHERE s.store_id = p_store
     AND s.empno    = v_sol.empno
     AND s.anio     = v_anio;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_saldo_configurado');
  END IF;

  SELECT coalesce(sum(dias), 0)::int,
         coalesce(sum(CASE WHEN tipo_bloque = 'suelto' THEN dias ELSE 0 END), 0)::int
    INTO v_usados, v_suel_usados
    FROM public.vacaciones_solicitudes
   WHERE store_id = p_store
     AND empno    = v_sol.empno
     AND anio     = v_anio
     AND id      <> v_sol.id
     AND estado IN ('pendiente', 'aprobada');

  IF v_usados + v_dias > v_saldo.dias_total THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sin_dias_suficientes',
                              'disponibles', greatest(0, v_saldo.dias_total - v_usados));
  END IF;

  IF array_length(v_saldo.bloques_fijos, 1) IS NOT NULL THEN
    IF v_sol.tipo_bloque = 'periodo6' AND v_dias <> 6 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'periodo_debe_ser_6');
    END IF;
    IF v_sol.tipo_bloque = 'suelto' AND v_suel_usados + v_dias > v_saldo.dias_sueltos THEN
      RETURN jsonb_build_object('ok', false, 'error', 'sueltos_agotados',
                                'disponibles', greatest(0, v_saldo.dias_sueltos - v_suel_usados));
    END IF;
  END IF;

  -- No encimar ni violar separación mínima con otros periodos del mismo empleado
  SELECT EXISTS (
    SELECT 1 FROM public.vacaciones_solicitudes o
     WHERE o.store_id = p_store
       AND o.empno    = v_sol.empno
       AND o.anio     = v_anio
       AND o.id      <> v_sol.id
       AND o.estado IN ('pendiente', 'aprobada')
       AND p_inicio <= (o.fecha_fin + v_saldo.min_separacion)
       AND p_fin    >= (o.fecha_inicio - v_saldo.min_separacion)
  ) INTO v_junto;
  IF v_junto THEN
    IF v_saldo.min_separacion > 0 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'periodos_juntos',
                                'min_separacion', v_saldo.min_separacion);
    ELSE
      RETURN jsonb_build_object('ok', false, 'error', 'empalme_propio');
    END IF;
  END IF;

  -- No empalmar con aprobadas de otra persona
  SELECT coalesce(split_part(btrim(e.nombre), ' ', 1), 'Otro compañero') INTO v_choque
    FROM public.vacaciones_solicitudes o
    LEFT JOIN public.empleados e ON e.store_id = o.store_id AND e.empno = o.empno
   WHERE o.store_id = p_store
     AND o.id      <> v_sol.id
     AND o.empno   <> v_sol.empno
     AND o.anio     = v_anio
     AND o.estado   = 'aprobada'
     AND p_inicio  <= o.fecha_fin
     AND p_fin     >= o.fecha_inicio
   ORDER BY o.creada_en ASC
   LIMIT 1;
  IF v_choque IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fecha_ocupada', 'por', v_choque);
  END IF;

  UPDATE public.vacaciones_solicitudes
     SET anio          = v_anio,
         fecha_inicio  = p_inicio,
         fecha_fin     = p_fin,
         dias          = v_dias,
         resuelta_en   = now(),
         resuelta_por  = v_quien,
         nota_gerencia = coalesce(v_nota, nota_gerencia)
   WHERE id = p_id AND store_id = p_store;

  BEGIN
    PERFORM public.avisar_a_(
      p_store,
      ARRAY[v_sol.empno],
      'Tus vacaciones cambiaron al ' || to_char(p_inicio, 'DD/MM') ||
        ' – ' || to_char(p_fin, 'DD/MM') || ' (' || v_dias || ' día(s))' ||
        coalesce(': ' || v_nota, '.'),
      'Cambio en tus vacaciones',
      'https://angeljesus8-blip.github.io/tablero-hes1217/horarios.html#sol'
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object('ok', true, 'dias', v_dias);
END $fn$;


-- ── 7 · Permisos de ejecución ───────────────────────────────
REVOKE ALL ON FUNCTION public.vacaciones_resumen(text, text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vacaciones_resumen(text, text, int) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.vacaciones_solicitar(text, text, date, date, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vacaciones_solicitar(text, text, date, date, text, text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.vacaciones_cancelar(text, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vacaciones_cancelar(text, text, bigint) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.vacaciones_resolver(text, text, bigint, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vacaciones_resolver(text, text, bigint, text, text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.vacaciones_bloqueo_guardar(text, text, bigint, int, text, date, date, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vacaciones_bloqueo_guardar(text, text, bigint, int, text, date, date, boolean, boolean) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.vacaciones_anular(text, text, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vacaciones_anular(text, text, bigint, text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.vacaciones_modificar(text, text, bigint, date, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vacaciones_modificar(text, text, bigint, date, date, text) TO anon, authenticated;


-- ── 8 · Fechas restringidas 2027 (tienda 1217, editables) ───
INSERT INTO public.vacaciones_bloqueos (store_id, anio, nombre, fecha_inicio, fecha_fin, tentativo, activo)
SELECT '1217', 2027, x.nombre, x.fi::date, x.ff::date, x.tent, true
  FROM (VALUES
    ('Semana Santa 2027 (SEP/DOF)',       '2027-03-22', '2027-04-03', false),
    ('Hot Sale 2027',                     '2027-05-24', '2027-06-01', false),
    ('Back to School 2027 (tentativo)',   '2027-08-16', '2027-09-05', true),
    ('Buen Fin 2027 (tentativo)',         '2027-11-12', '2027-11-15', true),
    ('Diciembre 2027',                    '2027-12-01', '2027-12-31', false)
  ) AS x(nombre, fi, ff, tent)
 WHERE NOT EXISTS (
   SELECT 1 FROM public.vacaciones_bloqueos b
    WHERE b.store_id = '1217' AND b.anio = 2027 AND b.nombre = x.nombre
 );
