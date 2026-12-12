-- ============================================================
--  DIAGNÓSTICO · aviso de ENTRADA 3 h antes · 12-dic-2026
-- ============================================================
--  SOLO LEE. No cambia nada. Responde, en este orden:
--    1 · ¿el SQL del aviso de entrada quedó en las dos funciones?
--    2 · ¿el reloj avisos_tick está agendado y corriendo?
--    3 · ¿cuántos avisos hay hoy de cada tipo? (si no hay `entrada`, la app
--        nunca mandó la lista con la versión nueva)
--    4 · cada aviso de entrada de hoy: hora, si se mandó y qué contestó OneSignal
--  Sale el NOMBRE (primera palabra), no el número de empleado.
-- ============================================================
WITH hoy AS (SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS d)
SELECT 1 AS orden, '1 · funciones con «entrada» (deben ser 2)' AS que,
       count(*)::text AS detalle
  FROM pg_proc
 WHERE proname IN ('avisos_semana_guardar', 'avisos_tick')
   AND pg_get_functiondef(oid) LIKE '%entrada%'
UNION ALL
SELECT 2, '2 · reloj avisos_tick',
       coalesce((SELECT schedule || ' · activo=' || active FROM cron.job WHERE jobname = 'avisos_tick'), 'NO AGENDADO')
UNION ALL
SELECT 3, '2 · última corrida del reloj',
       coalesce((SELECT to_char(d.start_time AT TIME ZONE 'America/Mexico_City', 'DD-MM HH24:MI') || ' · ' || d.status
                        || coalesce(' · ' || left(d.return_message, 80), '')
                   FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid
                  WHERE j.jobname = 'avisos_tick' ORDER BY d.start_time DESC LIMIT 1), 'sin corridas')
UNION ALL
SELECT 4, '3 · avisos de hoy por tipo',
       coalesce((SELECT string_agg(tipo || ': ' || n, ' · ' ORDER BY tipo)
                   FROM (SELECT a.tipo, count(*) n FROM public.horario_avisos a, hoy
                          WHERE a.store_id = '1217' AND a.fecha = hoy.d GROUP BY a.tipo) x), 'NINGUNO')
UNION ALL
SELECT 5, '3 · días con avisos de entrada (desde ayer)',
       coalesce((SELECT string_agg(to_char(fecha, 'DD-MM') || ': ' || n, ' · ' ORDER BY fecha)
                   FROM (SELECT a.fecha, count(*) n FROM public.horario_avisos a, hoy
                          WHERE a.store_id = '1217' AND a.tipo = 'entrada' AND a.fecha >= hoy.d - 1
                          GROUP BY a.fecha) x), 'NINGUNO')
UNION ALL
SELECT 6, '4 · entrada de hoy · ' || coalesce(split_part(e.nombre, ' ', 1), '¿sin ficha?'),
       to_char(a.hora, 'HH24:MI') || ' · enviado ' ||
       coalesce(to_char(a.enviado_en AT TIME ZONE 'America/Mexico_City', 'HH24:MI'), 'NO') || ' · ' ||
       coalesce(left(a.resultado::text, 120), 'sin respuesta')
  FROM public.horario_avisos a
  JOIN hoy ON a.fecha = hoy.d
  LEFT JOIN public.empleados e ON e.store_id = a.store_id AND e.empno = a.empno
 WHERE a.store_id = '1217' AND a.tipo = 'entrada'
ORDER BY 1, 2;
