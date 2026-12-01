/* Prueba de supabase_horario_con_sesion.sql (PGlite + pgcrypto):  node pruebas/sql_horario_con_sesion.mjs
   Pega, en orden, pin_diario → exige_pin → horario_con_sesion sobre una base mínima. Las cinco funciones se simulan con su
   FIRMA real y su forma de responder (NULL / {ok:false} a un número no activo; usan p_empno para decir de quién es).
   Usa la PGlite de ../arqueo. Datos de mentira: este repo es público. */
import fs from 'fs';
import { PGlite } from '../../arqueo/node_modules/@electric-sql/pglite/dist/index.js';
import { pgcrypto } from '../../arqueo/node_modules/@electric-sql/pglite/dist/contrib/pgcrypto.js';
const leer = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').split('now()').join("(current_setting('test.ahora')::timestamptz)");
const db = new PGlite({ extensions: { pgcrypto } });
let ok = 0, mal = 0;
const t = (n, c, extra = '') => { if (c) { ok++; console.log('  ok  ', n); } else { mal++; console.log('  MAL ', n, extra); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const uno = async (s, p) => (await q(s, p))[0];

await db.exec(`
 create role anon; create role authenticated;
 create schema auth; create schema extensions;
 create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 create function auth.jwt() returns jsonb language sql as $$ select '{}'::jsonb $$;
 grant usage on schema auth, public, extensions to anon, authenticated;
 create table tiendas(store_id text primary key, nombre text, ciudad text, gas_url text, vendedores text[], gas_token text,
                      hoja_auth text, sheet_url text, sku_reparacion text, activo bool default true, user_id uuid, asesor_pin text);
 create table empleados(id bigserial primary key, store_id text, empno text, nombre text, puesto text, admin bool, activo bool, user_id uuid, email text);
 create function public.admin_de(p text) returns boolean language sql stable security definer as $$ select false $$;
 create function public.login_empleado_filas_(p_pin text)
 returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
 language sql security definer set search_path = public as $$
   select t.store_id, t.nombre, t.ciudad, t.gas_url, to_jsonb(t.vendedores), e.empno, e.nombre, e.puesto, e.admin,
          t.gas_token, t.hoja_auth, t.sheet_url, t.sku_reparacion
     from empleados e join tiendas t on t.store_id = e.store_id where e.activo and e.empno = p_pin limit 1 $$;
 create function public.login_empleado(p_pin text)
 returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
 language sql security definer set search_path = public as $$ select * from public.login_empleado_filas_(p_pin) $$;
 create table login_intentos(ip text not null, en timestamptz not null default now());
 create table login_bloqueos(ip text primary key, hasta timestamptz not null);
 create function public.ip_cliente_() returns text language sql stable as $$ select null::text $$;
 insert into tiendas(store_id,nombre,gas_token) values ('1217','Angelopolis','llave-de-tienda-prueba'), ('9999','Otra','llave-otra-tienda-xx');
 insert into empleados(store_id,empno,nombre,puesto,admin,activo) values
   ('1217','100010','Jorge Medina Rejón','Gerente de Tienda',true,true), ('1217','100030','María Fuentes Bravo','Asesor de Tienda',false,true),
   ('9999','900001','Ana Ramírez Solís','Gerente de Tienda',true,true);
 -- las cinco, con su firma real
 create table horarios_config(store_id text, clave text, contenido jsonb);
 insert into horarios_config values ('1217','equipo','{"gerentes":["JORGE"]}'), ('9999','equipo','{"gerentes":["ANA"]}');
 create table tareas_hechas(store_id text, anio int, semana int, tarea text, dia int, hecha_por text, primary key(store_id,anio,semana,tarea,dia));
 create function public.horario_equipo(p_store_id text, p_empno text) returns json language sql stable security definer set search_path = public as $$
   select case when exists(select 1 from empleados e where e.store_id=p_store_id and e.empno=p_empno and e.activo)
     then (select json_object_agg(h.clave, h.contenido) from horarios_config h where h.store_id=p_store_id) else null end $$;
 create function public.tareas_semana(p_store_id text, p_empno text, p_anio int, p_semana int) returns json language sql stable security definer set search_path = public as $$
   select case when exists(select 1 from empleados e where e.store_id=p_store_id and e.empno=p_empno and e.activo)
     then coalesce((select json_agg(json_build_object('tarea',t.tarea,'mia',t.hecha_por is not distinct from p_empno)) from tareas_hechas t
                     where t.store_id=p_store_id and t.anio=p_anio and t.semana=p_semana), '[]'::json) else null end $$;
 create function public.tarea_marcar(p_store_id text, p_empno text, p_anio int, p_semana int, p_tarea text, p_dia int, p_hecha boolean default true)
 returns jsonb language plpgsql security definer set search_path = public as $$
 begin
   if not exists(select 1 from empleados e where e.store_id=p_store_id and e.empno=p_empno and e.activo) then return jsonb_build_object('ok',false,'error','no_autorizado'); end if;
   insert into tareas_hechas values (p_store_id,p_anio,p_semana,p_tarea,p_dia,p_empno) on conflict do nothing;
   return jsonb_build_object('ok',true,'por',p_empno);
 end $$;
 create function public.tareas_asignadas_mias(p_store_id text, p_empno text, p_desde date, p_hasta date) returns json language sql stable security definer set search_path = public as $$
   select case when exists(select 1 from empleados e where e.store_id=p_store_id and e.empno=p_empno and e.activo) then json_build_object('de', p_empno) else null end $$;
 create function public.tarea_asignada_marcar(p_store_id text, p_empno text, p_id bigint, p_hecha boolean default true) returns jsonb language plpgsql security definer set search_path = public as $$
 begin
   if not exists(select 1 from empleados e where e.store_id=p_store_id and e.empno=p_empno and e.activo) then return jsonb_build_object('ok',false,'error','no_autorizado'); end if;
   return jsonb_build_object('ok',true,'por',p_empno);
 end $$;
 -- alguien que llama POR DENTRO a horario_equipo (p. ej. un aviso)
 create function public.aviso_usa_horario(p_store_id text, p_empno text) returns json language sql security definer set search_path = public as $$
   select public.horario_equipo(p_store_id, p_empno) $$;
 grant execute on all functions in schema public to anon, authenticated;
 set test.ahora = '2026-12-01T16:00:00Z';
`);
for (const f of ['supabase_pin_diario.sql', 'supabase_exige_pin.sql', 'supabase_horario_con_sesion.sql']) await db.exec(leer(f));
await db.exec(leer('supabase_horario_con_sesion.sql'));
t('se pega en orden y dos veces', true);

const cods = Object.fromEntries((await q(`select empno, codigo from public.altas_pin_todos_('1217')`)).map((r) => [r.empno, r.codigo]));
const tokMaria = (await uno(`select public.pin_crear('100030',$1,'604817','x') r`, [cods['100030']])).r.fila.gas_token;

console.log('— la 1217 (exige PIN)');
t('horario SIN sesión, con un número bueno: nada', (await uno(`select public.horario_equipo('1217','100030') r`)).r === null);
t('horario con llave FALSA: nada', (await uno(`select public.horario_equipo('1217','100030','llave-falsa') r`)).r === null);
t('horario con la llave de TIENDA: nada', (await uno(`select public.horario_equipo('1217','100030','llave-de-tienda-prueba') r`)).r === null);
t('horario con su sesión: sí', JSON.stringify((await uno(`select public.horario_equipo('1217','100030',$1) r`, [tokMaria])).r).includes('JORGE'));
let r = (await uno(`select public.tarea_marcar('1217','100010',2026,49,'limpieza',1,true,$1) r`, [tokMaria])).r;
t('palomear con su sesión pero mandando OTRO número: queda a nombre de quien tiene la sesión', r.ok && r.por === '100030', JSON.stringify(r));
r = (await uno(`select public.tarea_marcar('1217','100030',2026,49,'limpieza',2,true) r`)).r;
t('palomear SIN sesión: no', r.ok === false && r.error === 'sin_sesion', JSON.stringify(r));
t('encargos SIN sesión: nada', (await uno(`select public.tareas_asignadas_mias('1217','100030','2026-12-01','2026-12-07') r`)).r === null);
t('encargos con sesión: los de quien tiene la sesión', (await uno(`select public.tareas_asignadas_mias('1217','100010','2026-12-01','2026-12-07',$1) r`, [tokMaria])).r.de === '100030');
t('marcar encargo SIN sesión: no', (await uno(`select public.tarea_asignada_marcar('1217','100030',1,true) r`)).r.error === 'sin_sesion');
t('tareas de la semana SIN sesión: nada; con sesión: sí', (await uno(`select public.tareas_semana('1217','100030',2026,49) r`)).r === null && Array.isArray((await uno(`select public.tareas_semana('1217','100030',2026,49,$1) r`, [tokMaria])).r));

console.log('— otra tienda (sin exige_pin): igual que hoy');
t('horario con número y SIN llave: sí, como hoy', JSON.stringify((await uno(`select public.horario_equipo('9999','900001') r`)).r).includes('ANA'));
t('palomear con número y sin llave: sí, como hoy', (await uno(`select public.tarea_marcar('9999','900001',2026,49,'limpieza',1) r`)).r.ok === true);
t('número que no existe en esa tienda: nada, como hoy', (await uno(`select public.horario_equipo('9999','555555') r`)).r === null);

console.log('— por dentro y permisos');
t('quien la llamaba por dentro sigue funcionando (va a la interna)', JSON.stringify((await uno(`select public.aviso_usa_horario('1217','100030') r`)).r).includes('JORGE'));
await db.exec('set role anon');
t('anon no llama las internas', await (async () => { try { await db.query(`select public.horario_equipo__abierta_('9999','900001')`); return false; } catch (e) { return /permission denied/.test(e.message); } })());
t('anon sí llama la puerta (y en la 1217 sin sesión no da nada)', (await uno(`select public.horario_equipo('1217','100030') r`)).r === null);
await db.exec('reset role');

console.log(`\n${ok} ok, ${mal} mal`);
process.exit(mal ? 1 : 0);
