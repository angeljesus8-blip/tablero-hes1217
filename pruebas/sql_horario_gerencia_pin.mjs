/* Prueba de supabase_horario_gerencia_pin.sql (PGlite + pgcrypto):  node pruebas/sql_horario_gerencia_pin.mjs
   Pega, en orden, pin_diario → exige_pin → horario_gerencia_pin. Las cuatro funciones de Ley Silla y avisos se simulan con la
   MISMA revisión que las reales (`public.admin_de(p_store)`), para probar la reescritura. Usa la PGlite de ../arqueo. */
import fs from 'fs';
import { PGlite } from '../../arqueo/node_modules/@electric-sql/pglite/dist/index.js';
import { pgcrypto } from '../../arqueo/node_modules/@electric-sql/pglite/dist/contrib/pgcrypto.js';
const leer = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').split('now()').join("(current_setting('test.ahora')::timestamptz)");
const db = new PGlite({ extensions: { pgcrypto } });
let ok = 0, mal = 0;
const t = (n, c, extra = '') => { if (c) { ok++; console.log('  ok  ', n); } else { mal++; console.log('  MAL ', n, extra); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const r1 = async (s, p) => (await q(s, p))[0].r;

await db.exec(`
 create role anon; create role authenticated;
 create schema auth; create schema extensions;
 create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 create function auth.jwt() returns jsonb language sql as $$ select '{}'::jsonb $$;
 grant usage on schema auth, public, extensions to anon, authenticated;
 create table tiendas(store_id text primary key, nombre text, ciudad text, gas_url text, vendedores text[], gas_token text,
                      hoja_auth text, sheet_url text, sku_reparacion text, activo bool default true, user_id uuid, asesor_pin text);
 create table empleados(id bigserial primary key, store_id text, empno text, nombre text, puesto text, admin bool, activo bool, user_id uuid, email text);
 create function public.admin_de(p text) returns boolean language sql stable security definer as $$
   select exists(select 1 from tiendas t where t.store_id=p and t.user_id=auth.uid())
       or exists(select 1 from empleados e where e.store_id=p and e.user_id=auth.uid() and e.activo and e.admin) $$;
 create function public.login_empleado_filas_(p_pin text)
 returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
 language sql security definer set search_path = public as $$
   select t.store_id, t.nombre, t.ciudad, t.gas_url, to_jsonb(t.vendedores), e.empno, e.nombre, e.puesto, e.admin,
          t.gas_token, t.hoja_auth, t.sheet_url, t.sku_reparacion from empleados e join tiendas t on t.store_id = e.store_id where e.activo and e.empno = p_pin limit 1 $$;
 create function public.login_empleado(p_pin text)
 returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
 language sql security definer set search_path = public as $$ select * from public.login_empleado_filas_(p_pin) $$;
 create table login_intentos(ip text not null, en timestamptz not null default now());
 create table login_bloqueos(ip text primary key, hasta timestamptz not null);
 create function public.ip_cliente_() returns text language sql stable as $$ select null::text $$;
 insert into tiendas(store_id,nombre,gas_token,user_id) values ('1217','Angelopolis','llave-tienda-1217','11111111-1111-1111-1111-111111111111');
 insert into empleados(store_id,empno,nombre,puesto,admin,activo,user_id) values
   ('1217','100010','Jorge Medina Rejón','Gerente de Tienda',true,true,'55555555-5555-5555-5555-555555555555'),
   ('1217','100020','Elena Navarro Gálvez','Subgerente de Tienda',true,true,null),
   ('1217','100030','María Fuentes Bravo','Asesor de Tienda',false,true,null);
 -- tablas del horario
 create table horarios_config(store_id text, clave text, contenido jsonb, updated_at timestamptz, primary key(store_id, clave));
 insert into horarios_config values ('1217','equipo','{"gerentes":["JORGE"]}', now());
 create table tareas_asignadas(id bigserial primary key, store_id text, fecha date, para_empno text, texto text, hecha_en timestamptz, hecha_por text);
 create table tareas_hechas(store_id text, anio int, semana int, tarea text, dia int check (dia between 0 and 6), hecha_por text, primary key(store_id,anio,semana,tarea,dia));
 -- las cuatro, con la revisión real admin_de(p_store)
 create function public.ley_silla_equipo(p_store text, p_desde date, p_hasta date) returns jsonb language plpgsql security definer set search_path = public as $$
 begin if not public.admin_de(p_store) then return jsonb_build_object('ok',false,'error','sin_permiso'); end if; return jsonb_build_object('ok',true); end $$;
 create function public.ley_silla_capturar(p_store text, p_fecha date, p_empno text, p_periodo int, p_salida time, p_regreso time) returns jsonb language plpgsql security definer set search_path = public as $$
 begin if not public.admin_de(p_store) then return jsonb_build_object('ok',false,'error','sin_permiso'); end if; return jsonb_build_object('ok',true,'para',p_empno); end $$;
 create function public.ley_silla_mias(p_store text, p_token text, p_empno text) returns jsonb language plpgsql security definer set search_path = public as $$
 begin return jsonb_build_object('ok',true,'gerencia', public.admin_de(p_store)); end $$;
 create function public.avisos_semana_guardar(p_store text, p_desde date, p_hasta date, p_filas jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
 begin if not public.admin_de(p_store) then return jsonb_build_object('ok',false,'error','sin_permiso'); end if; return jsonb_build_object('ok',true); end $$;
 grant execute on function public.ley_silla_equipo(text,date,date), public.ley_silla_capturar(text,date,text,int,time,time), public.avisos_semana_guardar(text,date,date,jsonb) to authenticated;
 set test.ahora = '2026-12-01T16:00:00Z';
`);
for (const f of ['supabase_pin_diario.sql', 'supabase_exige_pin.sql', 'supabase_horario_gerencia_pin.sql']) await db.exec(leer(f));
await db.exec(leer('supabase_horario_gerencia_pin.sql'));
t('se pega en orden y dos veces', true);

const cods = Object.fromEntries((await q(`select empno, codigo from public.altas_pin_todos_('1217')`)).map((r) => [r.empno, r.codigo]));
const tok = {};
for (const [n, pin] of [['100010', '482913'], ['100020', '731905'], ['100030', '604817']]) tok[n] = (await r1(`select public.pin_crear($1,$2,$3,'x') r`, [n, cods[n], pin])).fila.gas_token;

console.log('— A · Ley Silla y avisos aceptan el PIN de gerencia');
t('ley_silla_equipo con el PIN del gerente: sí', (await r1(`select public.ley_silla_equipo('1217','2026-12-01','2026-12-01',$1) r`, [tok['100010']])).ok === true);
t('…con el PIN de la subgerente (Admin): sí, como hoy con correo', (await r1(`select public.ley_silla_equipo('1217','2026-12-01','2026-12-01',$1) r`, [tok['100020']])).ok === true);
t('…con el PIN de un asesor: no', (await r1(`select public.ley_silla_equipo('1217','2026-12-01','2026-12-01',$1) r`, [tok['100030']])).ok === false);
t('…sin nada: no', (await r1(`select public.ley_silla_equipo('1217','2026-12-01','2026-12-01') r`)).ok === false);
await db.exec(`set test.uid='55555555-5555-5555-5555-555555555555'`);
t('…con el correo del gerente (como hoy): sí', (await r1(`select public.ley_silla_equipo('1217','2026-12-01','2026-12-01') r`)).ok === true);
await db.exec(`set test.uid=''`);
t('ley_silla_capturar con PIN de gerencia: sí', (await r1(`select public.ley_silla_capturar('1217','2026-12-01','100030',1,'12:00','12:15',$1) r`, [tok['100020']])).ok === true);
t('avisos_semana_guardar con PIN de gerencia: sí; de asesor: no', (await r1(`select public.avisos_semana_guardar('1217','2026-12-01','2026-12-07','[]',$1) r`, [tok['100010']])).ok === true
  && (await r1(`select public.avisos_semana_guardar('1217','2026-12-01','2026-12-07','[]',$1) r`, [tok['100030']])).ok === false);
t('ley_silla_mias (ya traía p_token): reconoce a gerencia por el PIN', (await r1(`select public.ley_silla_mias('1217',$1,'100010') r`, [tok['100010']])).gerencia === true);
t('quedó UNA sola versión de cada una (sin dos firmas)', (await q(`select proname, count(*)::int n from pg_proc where proname in ('ley_silla_equipo','ley_silla_capturar','avisos_semana_guardar','ley_silla_mias') group by proname`)).every((r) => r.n === 1));

console.log('— B · publicar, encargos y tareas con el PIN de gerencia');
t('gerencia_ok: gerente sí, asesor no, llave falsa no', (await r1(`select public.gerencia_ok('1217',$1) r`, [tok['100010']])) === true && (await r1(`select public.gerencia_ok('1217',$1) r`, [tok['100030']])) === false && (await r1(`select public.gerencia_ok('1217','x') r`)) === false);
t('leer la configuración: gerencia sí, asesor no', JSON.stringify(await r1(`select public.horario_config_leer('1217',$1,'equipo') r`, [tok['100010']])).includes('JORGE') && (await r1(`select public.horario_config_leer('1217',$1,'equipo') r`, [tok['100030']])) === null);
t('publicar con PIN de gerencia', (await r1(`select public.horario_config_guardar('1217',$1,'semanas_guardadas','{"s":1}') r`, [tok['100010']])).ok === true && (await q(`select 1 from horarios_config where clave='semanas_guardadas'`)).length === 1);
t('un asesor NO publica', (await r1(`select public.horario_config_guardar('1217',$1,'equipo','{}') r`, [tok['100030']])).error === 'sin_permiso');
t('clave rara: rechazada', (await r1(`select public.horario_config_guardar('1217',$1,'x; drop','{}') r`, [tok['100010']])).error === 'clave_invalida');
const e = await r1(`select public.encargo_crear('1217',$1,'2026-12-02','100030','Acomodar vitrina') r`, [tok['100010']]);
t('crear encargo con PIN de gerencia', e.ok === true && e.id > 0);
t('encargo para alguien que no existe: no', (await r1(`select public.encargo_crear('1217',$1,'2026-12-02','555555','x') r`, [tok['100010']])).error === 'no_existe');
t('un asesor NO crea encargos', (await r1(`select public.encargo_crear('1217',$1,'2026-12-02','100030','x') r`, [tok['100030']])).error === 'sin_permiso');
const lista = await r1(`select public.encargos_gerencia_lista('1217',$1,'2026-12-01','2026-12-07') r`, [tok['100010']]);
t('la lista de encargos de gerencia trae lo creado', Array.isArray(lista) && lista.length === 1 && lista[0].para_empno === '100030');
t('…y a un asesor no le da la de todos', (await r1(`select public.encargos_gerencia_lista('1217',$1,'2026-12-01','2026-12-07') r`, [tok['100030']])) === null);
t('marcar y desmarcar un encargo (gerencia)', (await r1(`select public.encargo_marcar_gerencia('1217',$1,$2,true) r`, [tok['100010'], e.id])).ok && (await q(`select hecha_en from tareas_asignadas where id=$1`, [e.id]))[0].hecha_en !== null);
t('borrar el encargo (gerencia)', (await r1(`select public.encargo_borrar('1217',$1,$2) r`, [tok['100010'], e.id])).ok && (await q(`select 1 from tareas_asignadas`)).length === 0);
t('tarea hecha (gerencia): marcar, ver y quitar', (await r1(`select public.tarea_hecha_gerencia('1217',$1,2026,49,'limpieza',1,true) r`, [tok['100010']])).ok
  && (await r1(`select public.tareas_hechas_gerencia_lista('1217',$1,2026,49) r`, [tok['100010']])).length === 1
  && (await r1(`select public.tarea_hecha_gerencia('1217',$1,2026,49,'limpieza',1,false) r`, [tok['100010']])).ok
  && (await r1(`select public.tareas_hechas_gerencia_lista('1217',$1,2026,49) r`, [tok['100010']])).length === 0);
t('día fuera de rango: error claro', (await r1(`select public.tarea_hecha_gerencia('1217',$1,2026,49,'limpieza',9,true) r`, [tok['100010']])).error === 'tarea_o_dia_invalido');

console.log('— permisos');
await db.exec('set role anon');
t('anon puede llamarlas (el PIN viaja con la clave publicable) y sin sesión no abren nada', (await r1(`select public.gerencia_ok('1217','') r`)) === false && (await r1(`select public.ley_silla_equipo('1217','2026-12-01','2026-12-01') r`)).ok === false);
await db.exec('reset role');

console.log(`\n${ok} ok, ${mal} mal`);
process.exit(mal ? 1 : 0);
