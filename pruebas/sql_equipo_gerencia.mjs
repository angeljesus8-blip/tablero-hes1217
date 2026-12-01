/* Prueba de supabase_equipo_gerencia.sql (PGlite + pgcrypto):  node pruebas/sql_equipo_gerencia.mjs
   Pega, en orden, supabase_pin_diario.sql → supabase_exige_pin.sql → supabase_equipo_gerencia.sql sobre una base mínima.
   Usa la PGlite de ../arqueo. Datos de mentira: este repo es público. */
import fs from 'fs';
import { PGlite } from '../../arqueo/node_modules/@electric-sql/pglite/dist/index.js';
import { pgcrypto } from '../../arqueo/node_modules/@electric-sql/pglite/dist/contrib/pgcrypto.js';
const leer = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').split('now()').join("(current_setting('test.ahora')::timestamptz)");
const db = new PGlite({ extensions: { pgcrypto } });
let ok = 0, mal = 0;
const t = (n, c, extra = '') => { if (c) { ok++; console.log('  ok  ', n); } else { mal++; console.log('  MAL ', n, extra); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const falla = async (s, p, re) => { try { await db.query(s, p); return false; } catch (e) { return re ? re.test(e.message) : true; } };

await db.exec(`
 create role anon; create role authenticated;
 create schema auth; create schema extensions;
 create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('email', current_setting('test.email',true)) $$;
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
          t.gas_token, t.hoja_auth, t.sheet_url, t.sku_reparacion
     from empleados e join tiendas t on t.store_id = e.store_id where e.activo and e.empno = p_pin limit 1 $$;
 create function public.login_empleado(p_pin text)
 returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
 language sql security definer set search_path = public as $$ select * from public.login_empleado_filas_(p_pin) $$;
 create table login_intentos(ip text not null, en timestamptz not null default now());
 create table login_bloqueos(ip text primary key, hasta timestamptz not null);
 create function public.ip_cliente_() returns text language sql stable as $$ select null::text $$;
 insert into tiendas(store_id,nombre,gas_token,user_id) values ('1217','Angelopolis','llave-de-tienda-prueba','11111111-1111-1111-1111-111111111111'),
                                                            ('9999','Otra','llave-otra-tienda-xx','99999999-9999-9999-9999-999999999999');
 insert into empleados(store_id,empno,nombre,puesto,admin,activo,user_id,email) values
   ('1217','100010','Jorge Medina Rejón','Gerente de Tienda',true,true,'55555555-5555-5555-5555-555555555555','gerente@prueba.mx'),
   ('1217','100020','Elena Navarro Gálvez','Subgerente de Tienda',true,true,null,null),
   ('1217','100030','María Fuentes Bravo','Asesor de Tienda',false,true,null,null),
   ('9999','900001','Ana Ramírez Solís','Gerente de Tienda',true,true,null,null);
 set test.ahora = '2026-12-01T16:00:00Z';
`);
for (const f of ['supabase_pin_diario.sql', 'supabase_exige_pin.sql', 'supabase_equipo_gerencia.sql']) await db.exec(leer(f));
await db.exec(leer('supabase_equipo_gerencia.sql'));
t('se pega en orden y dos veces', true);

// Sesiones de PIN (por la puerta real): códigos de alta desde el SQL Editor y pin_crear
const cods = Object.fromEntries((await q(`select empno, codigo from public.altas_pin_todos_('1217')`)).map((r) => [r.empno, r.codigo]));
const tok = {};
for (const [n, pin] of [['100010', '482913'], ['100020', '731905'], ['100030', '604817']])
  tok[n] = (await q(`select public.pin_crear($1,$2,$3,'prueba') r`, [n, cods[n], pin]))[0].r.fila.gas_token;
const otraTok = (await q(`select public.pin_crear('900001', (select codigo from public.altas_pin_todos_('9999') where empno='900001'), '258036','x') r`))[0].r.fila.gas_token;
const lista = async (token) => q(`select * from public.equipo_admin_lista('1217', $1)`, [token]);
const cambia = async (token, id, campo, valor) => (await q(`select public.equipo_cambiar('1217',$1,$2,$3,$4) r`, [token, id, campo, valor]))[0].r;
const id = Object.fromEntries((await db.query(`select empno, id from empleados`)).rows.map((r) => [r.empno, Number(r.id)]));

console.log('— quién puede');
t('el gerente con su PIN ve al equipo, con correos', (await lista(tok['100010'])).length === 3 && (await lista(tok['100010'])).some((r) => r.email === 'gerente@prueba.mx'));
t('el subgerente con su PIN: no (sí genera códigos de PIN, aparte)', (await lista(tok['100020'])).length === 0);
t('un asesor con su PIN: no', (await lista(tok['100030'])).length === 0);
t('llave falsa: no', (await lista('llave-falsa')).length === 0);
t('la llave de TIENDA tampoco (exige PIN)', (await lista('llave-de-tienda-prueba')).length === 0);
t('el gerente de OTRA tienda con su PIN: no', (await lista(otraTok)).length === 0);
await db.exec(`set test.uid='55555555-5555-5555-5555-555555555555'`);
t('el gerente con su CORREO ligado (sin PIN): sí', (await lista('')).length === 3);
await db.exec(`set test.uid='11111111-1111-1111-1111-111111111111'`);
t('la cuenta dueña (correo de tienda): sí, como hasta hoy', (await lista('')).length === 3);
await db.exec(`set test.uid=''`);

console.log('— ligar correos');
let r = await cambia(tok['100010'], id['100020'], 'email', '  Sub@Prueba.MX ');
t('el gerente pone el correo de la subgerente (en minúsculas y sin espacios)', r.ok && r.fila.email === 'sub@prueba.mx', JSON.stringify(r));
t('correo mal escrito: rechazado', (await cambia(tok['100010'], id['100030'], 'email', 'no-es-correo')).error === 'correo_invalido');
t('correo repetido en la tienda: rechazado', (await cambia(tok['100010'], id['100030'], 'email', 'sub@prueba.mx')).error === 'correo_repetido');
await db.exec(`update empleados set user_id='77777777-7777-7777-7777-777777777777' where empno='100020'`);   // la subgerente ya ligó
r = await cambia(tok['100010'], id['100020'], 'email', 'otro@prueba.mx');
t('si el correo CAMBIA, se suelta la cuenta ligada (se vuelve a ligar al entrar)', r.ok && r.fila.user_id === null);
r = await cambia(tok['100010'], id['100020'], 'email', '');
t('vacío quita el correo', r.ok && r.fila.email === null);
t('el subgerente NO cambia correos', (await cambia(tok['100020'], id['100030'], 'email', 'x@prueba.mx')).error === 'sin_permiso');

console.log('— Admin, bajas y candados');
t('el gerente da Admin a un asesor', (await cambia(tok['100010'], id['100030'], 'admin', 'true')).fila.admin === true);
t('el subgerente NO quita Admin a nadie (ni al gerente)', (await cambia(tok['100020'], id['100010'], 'admin', 'false')).error === 'sin_permiso');
t('nadie se quita el acceso a sí mismo', (await cambia(tok['100010'], id['100010'], 'admin', 'false')).error === 'a_ti_mismo');
await db.exec(`update empleados set admin=false where empno in ('100020','100030')`);
t('no se puede quitar al ÚLTIMO Admin', (await cambia(tok['100010'], id['100010'], 'activo', 'false')).error === 'ultimo_admin');
await db.exec(`update empleados set admin=true where empno='100020'`);
r = await cambia(tok['100010'], id['100030'], 'activo', 'false');
t('dar de baja a un asesor', r.ok && r.fila.activo === false);
t('…y su sesión de PIN deja de abrir al momento', !(await q(`select public.escritura_ok_('1217',$1) r`, [tok['100030']]))[0].r);
t('una ficha de OTRA tienda no se toca desde la 1217', (await cambia(tok['100010'], id['900001'], 'admin', 'false')).error === 'no_existe');
t('campo no permitido (p. ej. empno): rechazado', (await cambia(tok['100010'], id['100030'], 'empno', '1')).error === 'campo_invalido');

console.log('— puesto (1-dic-2026)');
r = await cambia(tok['100010'], id['100020'], 'puesto', 'Fieldmaster');
t('el gerente cambia un puesto a Fieldmaster', r.ok && r.fila.puesto === 'Fieldmaster', JSON.stringify(r));
t('…y el login lo entrega (el menú decide por él)', (await q(`select emp_puesto from public.login_empleado_filas_('100020')`))[0].emp_puesto === 'Fieldmaster');
t('puesto fuera de la lista: rechazado', (await cambia(tok['100010'], id['100020'], 'puesto', 'Gerente General')).error === 'valor_invalido');
t('cebo: mayúsculas distintas tampoco pasan', (await cambia(tok['100010'], id['100020'], 'puesto', 'fieldmaster')).error === 'valor_invalido');
t('el gerente NO se cambia el suyo (se quedaría fuera de es_gerente_)', (await cambia(tok['100010'], id['100010'], 'puesto', 'Asesor de Tienda')).error === 'tu_puesto');
t('el subgerente NO cambia puestos', (await cambia(tok['100020'], id['100010'], 'puesto', 'Asesor de Tienda')).error === 'sin_permiso');
r = await cambia(tok['100010'], id['100020'], 'puesto', 'Subgerente de Tienda');
t('se regresa a Subgerente', r.ok && r.fila.puesto === 'Subgerente de Tienda');

console.log('— altas');
const alta = async (token, n, nom, mail) => (await q(`select public.equipo_alta('1217',$1,$2,$3,'Asesor de Tienda',false,$4) r`, [token, n, nom, mail]))[0].r;
r = await alta(tok['100010'], '100040', 'Luis Bermúdez', '');
t('alta nueva', r.ok && r.fila.empno === '100040' && r.fila.activo === true);
t('número repetido de alguien activo: rechazado', (await alta(tok['100010'], '100040', 'Otro Nombre', '')).error === 'ya_existe');
r = await alta(tok['100010'], '100030', 'María Fuentes Bravo', '');
t('quien regresa (dado de baja) se reactiva', r.ok && r.fila.activo === true && r.fila.admin === false);
t('número con letras: rechazado', (await alta(tok['100010'], '10A01', 'Luis Bermúdez', '')).error === 'numero_invalido');
t('el subgerente NO da altas', (await alta(tok['100020'], '100050', 'Ana Quiroga', '')).error === 'sin_permiso');

console.log('— permisos');
await db.exec('set role anon');
t('anon puede llamarlas, pero sin sesión no hace nada', (await q(`select count(*)::int n from public.equipo_admin_lista('1217','')`))[0].n === 0);
t('anon no llama es_gerente_ ni quien_llama_', (await falla(`select public.es_gerente_('1217','x')`, [], /permission denied/)) && (await falla(`select public.quien_llama_('1217','x')`, [], /permission denied/)));
await db.exec('reset role');

console.log(`\n${ok} ok, ${mal} mal`);
process.exit(mal ? 1 : 0);
