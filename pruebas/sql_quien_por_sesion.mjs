/* Prueba de supabase_quien_por_sesion.sql con Postgres embebido (PGlite + pgcrypto):
     node pruebas/sql_quien_por_sesion.mjs
   Usa la PGlite de ../arqueo (como sql_pin_diario.mjs). Se corre a mano antes de pegar el SQL.

   Carga los .sql REALES de Mr Fix, venta_editar, catálogo, técnicos y equipo_lista, y:
     1 · ANTES del arreglo, comprueba que el ataque funciona (si no, la prueba no prueba nada);
     2 · aplica el arreglo dos veces (idempotente) y comprueba que el mismo ataque ya no pasa,
         que el gerente sigue pudiendo, que la bitácora anota el número de la sesión y que las
         tiendas sin PIN quedan como estaban;
     3 · el límite de intentos de la clave del técnico.
   Datos de mentira: este repo es público. */
import fs from 'fs';
import { PGlite } from '../../arqueo/node_modules/@electric-sql/pglite/dist/index.js';
import { pgcrypto } from '../../arqueo/node_modules/@electric-sql/pglite/dist/contrib/pgcrypto.js';

const reloj = (x) => x.split('now()').join("(current_setting('test.ahora')::timestamptz)");
const leer = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const db = new PGlite({ extensions: { pgcrypto } });
let ok = 0, mal = 0;
const t = (n, c, extra = '') => { if (c) { ok++; console.log('  ok  ', n); } else { mal++; console.log('  MAL ', n, extra); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const uno = async (s, p) => (await q(s, p))[0];
const falla = async (s, p, re) => { try { await db.query(s, p); return false; } catch (e) { return re ? re.test(e.message) : true; } };

await db.exec(`
 create role anon; create role authenticated;
 create schema auth; create schema extensions;
 create extension if not exists pgcrypto with schema extensions;
 create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('email', current_setting('test.email',true)) $$;
 grant usage on schema auth, public, extensions to anon, authenticated;
 create table tiendas(store_id text primary key, nombre text, ciudad text, gas_url text, vendedores text[], gas_token text,
                      hoja_auth text, sheet_url text, sku_reparacion text, activo bool default true, user_id uuid, asesor_pin text);
 create table empleados(id bigserial, store_id text, empno text, nombre text, puesto text, admin bool, activo bool, user_id uuid);
 create function public.admin_de(p text) returns boolean language sql stable security definer as $$
   select exists(select 1 from tiendas t where t.store_id=p and t.user_id=auth.uid()) $$;
 create function public.login_empleado_filas_(p_pin text)
 returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
 language sql security definer set search_path = public as $$
   select t.store_id, t.nombre, t.ciudad, t.gas_url, to_jsonb(t.vendedores), e.empno, e.nombre, e.puesto, e.admin,
          t.gas_token, t.hoja_auth, t.sheet_url, t.sku_reparacion
     from empleados e join tiendas t on t.store_id = e.store_id
    where e.activo and coalesce(t.activo,true) and length(coalesce(p_pin,'')) >= 4 and e.empno = p_pin limit 1 $$;
 create function public.login_empleado(p_pin text)
 returns table (store_id text, nombre text, ciudad text, gas_url text, vendedores jsonb, emp_no text, emp_nombre text,
                emp_puesto text, emp_admin boolean, gas_token text, hoja_auth text, sheet_url text, sku_reparacion text)
 language sql security definer set search_path = public as $$ select * from public.login_empleado_filas_(p_pin) $$;
 create table login_intentos(ip text not null, en timestamptz not null default now());
 create table login_bloqueos(ip text primary key, hasta timestamptz not null);
 create function public.ip_cliente_() returns text language sql stable set search_path = public as $$
   select nullif(trim(nullif(current_setting('request.headers', true), '')::json->>'cf-connecting-ip'), '') $$;
 create function public.escritura_ok_(p_store text, p_token text) returns boolean language sql stable security definer set search_path = public as $$
   select exists(select 1 from tiendas t where t.store_id = p_store and coalesce(t.activo,true) and length(coalesce(p_token,'')) >= 8 and p_token = t.gas_token) $$;
 -- lo mínimo de ventas que necesita venta_editar
 create table ventas(id bigserial primary key, store_id text, captura_id text, serie text, sku text, descripcion text,
                     precio numeric, vendedor text, con_seguro bool, vendida_en timestamptz, dia_venta date,
                     de_exhibicion bool default false, capturado_por text, foto_url text, grupo text,
                     unique(store_id, serie, dia_venta));
 create table apartados(id bigserial, venta_id bigint);
 create table inventario_corte(store_id text, sku text, vendidas int, tomado_en timestamptz);
 create table venta_fotos(store_id text, captura_id text, imagen bytea, mime text);
 -- puede_admin vive en otro archivo; su forma mínima: ficha con Admin
 create function public.puede_admin(p_store_id text, p_empno text) returns boolean language sql stable security definer as $$
   select exists(select 1 from empleados e where e.store_id=p_store_id and e.empno=p_empno and e.activo and e.admin) $$;
 insert into tiendas(store_id,nombre,gas_token) values ('1217','Angelopolis','llave-de-tienda-prueba'),
                                                       ('9999','Otra','llave-otra-tienda-xx');
 insert into empleados(store_id,empno,nombre,puesto,admin,activo) values
   ('1217','100001','Jorge Medina Rejón','asesor',false,true),
   ('1217','100002','Elena Navarro Gálvez','subgerente',true,true),
   ('1217','100003','María Fuentes Bravo','asesor',false,true),
   ('9999','900001','Ana Ramírez Solís','gerente',true,true),
   ('9999','900002','Luis Ortega Vidal','asesor',false,true);
 set test.ahora = '2026-12-01T16:00:00Z';
`);

await db.exec(reloj(leer('supabase_pin_diario.sql')));
await db.exec(reloj(leer('supabase_exige_pin.sql')));
await db.exec(leer('supabase_venta_editar.sql'));
await db.exec(leer('supabase_accesorios.sql'));
await db.exec(leer('supabase_accesorios_catalogo.sql'));
await db.exec(leer('supabase_reparaciones.sql'));
// En CRLF a propósito: así puede llegar el cuerpo si se pegó desde un archivo de Windows
await db.exec(leer('supabase_mrfix_corregir.sql').replace(/\r?\n/g, '\r\n'));
await db.exec(leer('supabase_tecnicos.sql'));
await db.exec(leer('supabase_equipo_lista.sql'));
// venta_eliminar tal como está en el repo (supabase_escrituras_resto.sql): el archivo entero trae
// mucho más (EOL, avisos, combos…), así que se recorta SOLO esa función, con su cuerpo real.
const resto = leer('supabase_escrituras_resto.sql');
const ini = resto.indexOf('CREATE OR REPLACE FUNCTION public.venta_eliminar(');
const VENTA_ELIMINAR_VIEJA = resto.slice(ini, resto.indexOf('END $fn$;', ini) + 'END $fn$;'.length)
  + '\nGRANT EXECUTE ON FUNCTION public.venta_eliminar(text,text,text) TO anon, authenticated;';
await db.exec(VENTA_ELIMINAR_VIEJA);
// venta_guardar viva = la de supabase_candado.sql. candado_ok_ en su forma del paso 2 (ya pegado):
// sin llave buena no se escribe. Se recorta solo la función, con su cuerpo real.
const cand = leer('supabase_candado.sql');
const iv = cand.indexOf('CREATE FUNCTION public.venta_guardar(');
await db.exec(`create function public.candado_ok_(p_store text, p_token text, p_funcion text) returns boolean
  language sql security definer set search_path = public as $$ select public.escritura_ok_(p_store, p_token) $$;`);
await db.exec(cand.slice(iv, cand.indexOf('END $fn$;', iv) + 'END $fn$;'.length));
await db.exec(leer('supabase_accesorios_reporte.sql'));   // unaccent_, que usa el concurso
await db.exec(leer('supabase_concurso.sql'));
await db.exec(`set request.headers = '{"cf-connecting-ip":"1.2.3.4"}'`);

const tok = async (emp) => (await uno(`select public.sesion_abrir_('1217',$1,'prueba') r`, [emp])).r;
const ASESOR = await tok('100001');
const SUB = await tok('100002');
t('exige_pin activo en la 1217', (await uno(`select exige_pin from tiendas where store_id='1217'`)).exige_pin === true);

const sembrar = async () => {
  await db.exec(`delete from accesorios_ventas; delete from reparaciones; delete from mrfix_ediciones; delete from ventas_ediciones; delete from ventas;
    insert into accesorios_ventas(store_id,ticket,producto,sku,cantidad,precio,importe,vendedor,vendida_en,captura_id)
      values ('1217','T1','MICA','43739',1,199,199,'Jorge','2026-12-01T15:00:00Z','cap1'),
             ('9999','T9','MICA','43739',1,199,199,'Luis','2026-12-01T15:00:00Z','cap9');
    insert into reparaciones(store_id,ticket,importe,recibida_en,captura_id)
      values ('1217','R1',500,'2026-12-01T15:00:00Z','cap2');
    insert into ventas(store_id,captura_id,serie,sku,precio,vendedor,con_seguro,vendida_en,dia_venta)
      values ('1217','v1','SERIE1','111',9999,'Jorge',false,'2026-12-01T15:00:00Z','2026-12-01');`);
};
const idAcc = async (s = '1217') => (await uno(`select id from accesorios_ventas where store_id=$1`, [s]))?.id;
const idRep = async () => (await uno(`select id from reparaciones where store_id='1217'`))?.id;
const r = async (s, p) => (await uno(s, p)).r;

const borrarAcc = (token, quien) => idAcc().then((id) => r(`select public.accesorio_eliminar('1217',$1,$2,$3) r`, [token, id, quien]));
const editarAcc = (token, quien) => idAcc().then((id) => r(
  `select public.accesorio_editar('1217',$1,$2,'T1','MICA','43739',2,199,398,'Jorge','2026-12-01',$3) r`, [token, id, quien]));
const editarRep = (token, quien) => idRep().then((id) => r(
  `select public.reparacion_editar('1217',$1,$2,'R1',1,'2026-12-01',$3) r`, [token, id, quien]));
const editarVenta = (token, quien) => r(
  `select public.venta_editar('1217',$1,'v1','SERIE1','111',null,1,'Jorge',false,'2026-12-01',$2) r`, [token, quien]);
const catGuardar = (token, quien) => r(
  `select public.accesorio_catalogo_guardar('1217',$1,'MICA X',99,1,null,'ARTX','43739',$2) r`, [token, quien]);
const equipo = (token, quien) => q(`select * from public.equipo_lista('1217',$1,$2)`, [token, quien]);

console.log('— 1 · SIN el arreglo: el asesor con su PIN se hace pasar por gerente (el hueco)');
await sembrar();
t('borra un ticket de Mr Fix mandando el número VACÍO', (await borrarAcc(ASESOR, '')).ok === true);
await sembrar();
t('edita una reparación mandando el número del subgerente', (await editarRep(ASESOR, '100002')).ok === true);
t('…y la bitácora anota al subgerente, que no hizo nada',
  (await uno(`select quien from mrfix_ediciones order by editado_en desc limit 1`)).quien === '100002');
t('corrige una venta con el número VACÍO', (await editarVenta(ASESOR, '')).ok === true);
t('lee la lista del equipo con el número del subgerente', (await equipo(ASESOR, '100002')).length > 0);
const guardaAcc = (tkt, quien) => r(`select public.accesorio_guardar('1217',$1,$2,'MICA','43739',1,199,'Jorge','2026-12-01',null,$3) r`, [ASESOR, tkt, quien]);
const capAcc = async (tkt) => (await uno(`select capturado_por c from accesorios_ventas where ticket=$1`, [tkt])).c;
t('guarda un accesorio anotando como «capturado por» al subgerente',
  (await guardaAcc('G0', '100002')).ok === true && (await capAcc('G0')) === '100002');

console.log('— 2 · CON el arreglo (pegado dos veces)');
const fix = reloj(leer('supabase_quien_por_sesion.sql'));   // el bloqueo usa el reloj de prueba
await db.exec(fix); await db.exec(fix);
t('se puede pegar dos veces', true);
const comp = await uno(fix.slice(fix.indexOf('SELECT', fix.lastIndexOf('-- COMPROBAR'))));
t('su COMPROBAR da 13 · 0 · true', Number(comp.arregladas_13) === 13 && Number(comp.internas_abiertas_0) === 0 && comp.tecnico_con_limite === true, JSON.stringify(comp));
const veces = await uno(`select count(*)::int n from regexp_matches((select prosrc from pg_proc where proname='accesorio_editar'), 'quien_sesion_', 'g')`);
t('el arreglo entra UNA sola vez en el cuerpo', veces.n === 1);
t('los permisos se conservan (anon puede llamar accesorio_editar)',
  (await uno(`select has_function_privilege('anon', 'public.accesorio_editar(text,text,bigint,text,text,text,integer,numeric,numeric,text,date,text)', 'EXECUTE') r`)).r);

await sembrar();
for (const [nombre, f] of [['accesorio_eliminar', borrarAcc], ['accesorio_editar', editarAcc], ['reparacion_editar', editarRep],
                           ['venta_editar', editarVenta], ['accesorio_catalogo_guardar', catGuardar]]) {
  const a = await f(ASESOR, ''), b = await f(ASESOR, '100002');
  t(`asesor NO puede ${nombre} (vacío ni con el número del subgerente)`, a.ok === false && b.ok === false, JSON.stringify([a, b]));
}
t('…y el ticket sigue ahí', (await idAcc()) != null);
t('…y la bitácora no tiene nada falso', (await uno(`select count(*)::int n from mrfix_ediciones`)).n === 0);
t('equipo_lista al asesor: nada, aunque diga ser el subgerente', (await equipo(ASESOR, '100002')).length === 0);

t('el subgerente SÍ corrige, aunque su teléfono mande el número vacío', (await editarAcc(SUB, '')).ok === true);
t('…y la bitácora anota SU número (el de la sesión)',
  (await uno(`select quien from mrfix_ediciones order by editado_en desc limit 1`)).quien === '100002');
t('el subgerente corrige aunque el teléfono mande el número de un asesor', (await editarRep(SUB, '100001')).ok === true);
t('…y la bitácora anota al subgerente, no al asesor',
  (await uno(`select quien from mrfix_ediciones order by editado_en desc limit 1`)).quien === '100002');
t('el subgerente corrige una venta', (await editarVenta(SUB, '100002')).ok === true);
t('…y ventas_ediciones anota su número', (await uno(`select quien from ventas_ediciones order by 1 desc limit 1`)).quien === '100002');
t('el subgerente ve la lista del equipo', (await equipo(SUB, '')).length > 0);
t('el subgerente borra un ticket', (await borrarAcc(SUB, '')).ok === true && (await idAcc()) == null);

t('sin sesión (llave de tienda vieja) nada cambia: no autorizado',
  (await editarRep('llave-de-tienda-prueba', '')).ok === false);

console.log('— 3 · Tienda SIN PIN (llave de tienda): igual que antes');
await sembrar();
const id9 = await idAcc('9999');
t('con la llave de tienda y número de gerente, corrige',
  (await r(`select public.accesorio_editar('9999','llave-otra-tienda-xx',$1,'T9','MICA','43739',1,199,199,'Luis','2026-12-01','900001') r`, [id9])).ok === true);
t('con la llave de tienda y número de asesor, NO',
  (await r(`select public.accesorio_editar('9999','llave-otra-tienda-xx',$1,'T9','MICA','43739',1,199,199,'Luis','2026-12-01','900002') r`, [id9])).ok === false);

console.log('— 4 · Clave del técnico: límite de intentos');
await db.exec(`insert into tecnicos_acceso(store_id,nombre,clave) values ('1217','Técnico de prueba','clave-buena-larga-1')`);
const lista = (clave) => q(`select * from public.accesorios_tecnico_lista('1217',$1)`, [clave]);
t('clave buena: entra', (await lista('clave-buena-larga-1')).length > 0);
for (let i = 0; i < 19; i++) await lista('mala-' + i);
t('19 fallos: todavía no bloquea', (await lista('clave-buena-larga-1')).length > 0);
await lista('mala-20');
t('al fallo 20: bloqueada, ni con la clave buena', await falla(`select * from public.accesorios_tecnico_lista('1217','clave-buena-larga-1')`, [], /demasiados_intentos/));
t('…también la foto', await falla(`select public.accesorios_tecnico_foto('1217','clave-buena-larga-1','cap1')`, [], /demasiados_intentos/));
t('el contador es APARTE del PIN: la IP no queda bloqueada para el login de la tienda',
  (await uno(`select count(*)::int n from login_bloqueos where ip='1.2.3.4'`)).n === 0);
await db.exec(`set request.headers = '{"cf-connecting-ip":"5.6.7.8"}'`);
t('otra IP no se ve afectada', (await lista('clave-buena-larga-1')).length > 0);
await db.exec(`set test.ahora = '2026-12-01T16:20:00Z'; set request.headers = '{"cf-connecting-ip":"1.2.3.4"}'`);
t('a los 20 minutos se desbloquea sola', (await lista('clave-buena-larga-1')).length > 0);
await db.exec(`reset request.headers`);
for (let i = 0; i < 25; i++) await lista('sin-ip-' + i);
t('sin IP (SQL Editor) no cuenta ni bloquea', (await lista('clave-buena-larga-1')).length > 0);

console.log('— 5 · Borrar una venta (supabase_venta_eliminar_sesion.sql)');
await db.exec(`set request.headers = '{"cf-connecting-ip":"1.2.3.4"}'`);
const V = (cap, serie, quien) => db.query(
  `insert into ventas(store_id,captura_id,serie,sku,precio,vendedor,con_seguro,vendida_en,dia_venta,capturado_por)
   values ('1217',$1,$2,'111',9999,'Jorge',false,'2026-12-01T15:00:00Z','2026-12-01',$3)`, [cap, serie, quien]);
const borrar = (token, cap, store = '1217') => r(`select public.venta_eliminar($1,$2,$3) r`, [store, token, cap]);
const existe = async (cap) => (await uno(`select count(*)::int n from ventas where captura_id=$1`, [cap])).n === 1;
const bita = () => q(`select quien, antes, despues from ventas_ediciones where despues ? 'borrada' order by id`);

await db.exec(`delete from ventas; delete from ventas_ediciones; delete from apartados`);
await V('de-maria', 'S-M1', '100003');
t('SIN el arreglo: el asesor borra la venta que capturó OTRA persona', (await borrar(ASESOR, 'de-maria')).ok === true && !(await existe('de-maria')));
t('…y no queda rastro', (await bita()).length === 0);

const fixV = leer('supabase_venta_eliminar_sesion.sql');
await db.exec(fixV); await db.exec(fixV);
const compV = await uno(fixV.slice(fixV.indexOf('SELECT', fixV.lastIndexOf('-- COMPROBAR'))));
t('se pega dos veces y su COMPROBAR da true · true · 0',
  compV.puerta_puesta === true && compV.interna_una === true && Number(compV.interna_abierta_0) === 0, JSON.stringify(compV));

await db.exec(`delete from ventas; delete from ventas_ediciones`);
await V('de-maria', 'S-M1', '100003'); await V('vieja', 'S-V1', null); await V('mia', 'S-J1', '100001');
const a1 = await borrar(ASESOR, 'de-maria');
t('el asesor NO borra la de otra persona, y se le dice por qué', a1.ok === false && /capturaste tú/.test(a1.error) && await existe('de-maria'), JSON.stringify(a1));
t('el asesor NO borra una vieja sin capturado_por', (await borrar(ASESOR, 'vieja')).ok === false && await existe('vieja'));
t('el asesor SÍ borra la suya («Eliminar captura» sigue funcionando)', (await borrar(ASESOR, 'mia')).borradas === 1 && !(await existe('mia')));
let b = await bita();
t('…y queda en la bitácora: quién, la venta completa y «borrada»',
  b.length === 1 && b[0].quien === '100001' && b[0].antes.serie === 'S-J1' && b[0].despues.borrada === true, JSON.stringify(b));
t('el subgerente borra la de otra persona', (await borrar(SUB, 'de-maria')).borradas === 1 && !(await existe('de-maria')));
t('el subgerente borra una vieja sin capturado_por', (await borrar(SUB, 'vieja')).borradas === 1);
b = await bita();
t('…y la bitácora anota al subgerente', b.length === 3 && b[1].quien === '100002' && b[2].quien === '100002');

await V('apartada', 'S-A1', '100001');
await db.exec(`insert into apartados(venta_id) select id from ventas where captura_id='apartada'`);
const a2 = await borrar(SUB, 'apartada');
t('la entrega de un apartado sigue protegida (lo dice la interna, intacta)', a2.ok === false && /Preventa/.test(a2.error) && await existe('apartada'));
t('…y no deja rastro de un borrado que no hubo', (await bita()).length === 3);
const a3 = await borrar(ASESOR, 'nunca-subio');
t('la que nunca subió: ok y 0 borradas, como siempre', a3.ok === true && a3.borradas === 0 && (await bita()).length === 3);
t('sin sesión: no autorizado', (await borrar('llave-de-tienda-prueba', 'apartada')).ok === false);
t('la interna no la puede llamar anon',
  (await uno(`select has_function_privilege('anon','public.venta_eliminar__base_(text,text,text)','EXECUTE') r`)).r === false);

await db.query(`insert into ventas(store_id,captura_id,serie,sku,precio,vendedor,con_seguro,vendida_en,dia_venta)
  values ('9999','v9','S-9','111',1,'Luis',false,'2026-12-01T15:00:00Z','2026-12-01')`);
t('tienda SIN PIN: con su llave borra como antes', (await borrar('llave-otra-tienda-xx', 'v9', '9999')).borradas === 1);
t('…y ahora también deja rastro', (await uno(`select count(*)::int n from ventas_ediciones where store_id='9999' and despues ? 'borrada'`)).n === 1);

// Cebo: alguien repega supabase_escrituras_resto.sql → la puerta se pierde
await db.exec(VENTA_ELIMINAR_VIEJA);
await V('de-maria2', 'S-M2', '100003');
t('CEBO: repegar el archivo viejo devuelve el hueco (por eso el aviso)', (await borrar(ASESOR, 'de-maria2')).ok === true);
await db.exec(fixV);
await V('de-maria3', 'S-M3', '100003');
t('…y repegar este lo cierra otra vez, con UNA sola interna',
  (await borrar(ASESOR, 'de-maria3')).ok === false &&
  (await uno(`select count(*)::int n from pg_proc where proname='venta_eliminar__base_'`)).n === 1);
console.log('— 6 · «Capturado por» al guardar: el de la sesión');
await db.exec(`delete from ventas`);
t('accesorio: el teléfono dice subgerente, se anota al asesor de la sesión',
  (await guardaAcc('G1', '100002')).ok === true && (await capAcc('G1')) === '100001');
t('accesorio: con el número vacío, también el de la sesión',
  (await guardaAcc('G2', '')).ok === true && (await capAcc('G2')) === '100001');
t('reparación: el de la sesión',
  (await r(`select public.reparacion_guardar('1217',$1,'RG1',300,'2026-12-01',null,'100002') r`, [ASESOR])).ok === true &&
  (await uno(`select capturado_por c from reparaciones where ticket='RG1'`)).c === '100001');
const vg = await r(`select public.venta_guardar(p_store=>'1217', p_serie=>'S-G1', p_sku=>'111', p_precio=>1,
  p_vendedor=>'Jorge', p_seguro=>false, p_fecha=>'01/12/2026', p_captura_id=>'vg1', p_token=>$1, p_quien=>'100002') r`, [ASESOR]);
t('venta: el de la sesión', vg.ok === true &&
  (await uno(`select capturado_por c from ventas where captura_id='vg1'`)).c === '100001', JSON.stringify(vg));
t('…y esa venta el asesor sí la puede borrar (es suya de verdad)', (await borrar(ASESOR, 'vg1')).borradas === 1);
const vg2 = await r(`select public.venta_guardar(p_store=>'1217', p_serie=>'S-G2', p_sku=>'111', p_precio=>1,
  p_vendedor=>'Jorge', p_seguro=>false, p_fecha=>'01/12/2026', p_captura_id=>'vg2', p_token=>$1, p_quien=>'100001') r`, [SUB]);
t('una venta que captura el subgerente a nombre de un asesor queda como suya (no del asesor)', vg2.ok === true &&
  (await uno(`select capturado_por c from ventas where captura_id='vg2'`)).c === '100002');
t('…y el asesor no la puede borrar', (await borrar(ASESOR, 'vg2')).ok === false);
const cg = (await q(`select prosrc from pg_proc where proname='concurso_guardar'`))[0].prosrc;
t('concurso: la función toma el número de la sesión antes de todo',
  /BEGIN[ \t\r]*\n\s*-- Quién es lo dice la sesión[^\n]*\n\s*p_quien := public\.quien_sesion_\(p_store, p_token, p_quien\);/.test(cg));
t('venta sin sesión: no se guarda (el candado sigue mandando)',
  (await r(`select public.venta_guardar(p_store=>'1217', p_serie=>'S-G3', p_token=>'llave-de-tienda-prueba') r`)).ok === false);
t('tienda sin PIN: guarda y anota lo que manda el teléfono, como antes',
  (await r(`select public.accesorio_guardar('9999','llave-otra-tienda-xx','G9','MICA','43739',1,199,'Luis','2026-12-01',null,'900002') r`)).ok === true &&
  (await uno(`select capturado_por c from accesorios_ventas where ticket='G9'`)).c === '900002');

console.log(`\n${ok} ok · ${mal} mal`);
process.exit(mal ? 1 : 0);
