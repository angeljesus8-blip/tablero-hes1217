/* Prueba de supabase_checadas.sql (+ paso 2) con Postgres embebido (PGlite + pgcrypto):
     node pruebas/sql_checadas.mjs
   Usa la PGlite de ../arqueo (como sql_sesion_resto.mjs). Se corre a mano antes de pegar el SQL.

   Lo que se exige (regla del 11-dic-2026: «las checadas no se corrigen»; QR bajo el reloj checador):
     1 · el número sale de la SESIÓN del PIN: sin sesión, con la llave de tienda o con la sesión
         de otra tienda no se checa;
     2 · sin el QR VIGENTE no se checa; uno inventado no deja rastro; uno RETIRADO (foto vieja)
         queda en checadas_rechazos; solo gerencia genera el QR y el anterior muere al instante;
     3 · el orden entrada → comida → regreso → salida, y la salida aunque la comida quede abierta;
     4 · la hora es la del servidor; nadie corrige ni borra, ni el dueño de la base;
     5 · cada quien lee solo lo suyo; el equipo y los rechazos, solo gerencia;
     6 · la Ley Silla también pide el QR, y tras el paso 2 la llamada directa ya no existe para la app;
     7 · pegarlo dos veces no cambia nada y los COMPROBAR dan lo que dicen.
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
// Un error de la base cuenta como respuesta (y sale como MAL), no tumba la prueba.
const r = async (s, p) => { try { return (await uno(s, p)).r; } catch (e) { return { ok: false, error: 'EXCEPCION: ' + e.message }; } };
const falla = async (s) => { try { await db.exec(s); return null; } catch (e) { return e.message; } };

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
 create table ventas(id bigserial primary key, store_id text, captura_id text, serie text, sku text, descripcion text,
                     precio numeric, vendedor text, con_seguro bool, vendida_en timestamptz, dia_venta date,
                     de_exhibicion bool default false, capturado_por text, foto_url text, grupo text,
                     unique(store_id, serie, dia_venta));
 create table apartados(id bigserial, venta_id bigint);
 create table inventario_corte(store_id text, sku text, vendidas int, tomado_en timestamptz);
 create table venta_fotos(store_id text, captura_id text, imagen bytea, mime text);
 create function public.puede_admin(p_store_id text, p_empno text) returns boolean language sql stable security definer as $$
   select exists(select 1 from empleados e where e.store_id=p_store_id and e.empno=p_empno and e.activo and e.admin) $$;
 -- comisiones: la tabla de supabase_migracion_esquema.sql (+ periodo_gar)
 create table comisiones(store_id text, empno text, nombre text, puesto text, venta numeric, ppto_pct numeric,
                         alcance numeric, gar_pct numeric, gar_pzas int, gar_elegible int, gar_monto numeric,
                         periodo text, periodo_gar text, updated_at timestamptz default now(), primary key(store_id, empno));
 insert into tiendas(store_id,nombre,gas_token) values ('1217','Angelopolis','llave-de-tienda-prueba'),
                                                       ('9999','Otra','llave-otra-tienda-xx');
 insert into empleados(store_id,empno,nombre,puesto,admin,activo) values
   ('1217','100001','Jorge Medina Rejón','asesor',false,true),
   ('1217','100002','Elena Navarro Gálvez','subgerente',true,true),
   ('1217','100003','María Fuentes Bravo','asesor',false,true),
   ('9999','900001','Ana Ramírez Solís','gerente',true,true),
   ('9999','900002','Luis Ortega Vidal','asesor',false,true);
 insert into comisiones(store_id,empno,nombre,venta) values
   ('1217','100001','Jorge',1000),('1217','100002','Elena',2000),('1217','100003','María',3000),
   ('9999','900001','Ana',500),('9999','900002','Luis',400);
 set test.ahora = '2026-12-01T16:00:00Z';
`);

await db.exec(reloj(leer('supabase_pin_diario.sql')));
await db.exec(reloj(leer('supabase_exige_pin.sql')));
await db.exec(leer('supabase_venta_editar.sql'));            // puede_gestionar_
await db.exec(leer('supabase_comisiones_gerente_correo.sql'));
await db.exec(reloj(leer('supabase_ley_silla.sql')));
await db.exec(leer('supabase_accesorios.sql'));
await db.exec(leer('supabase_accesorios_reporte.sql'));
await db.exec(leer('supabase_concurso.sql'));
const qps = leer('supabase_quien_por_sesion.sql');
const iq = qps.indexOf('CREATE OR REPLACE FUNCTION public.quien_sesion_(');
await db.exec(qps.slice(iq, qps.indexOf('$$;', qps.indexOf('AS $$', iq)) + 3));
const SR = leer('supabase_sesion_resto.sql');
await db.exec(SR.slice(0, SR.lastIndexOf('-- COMPROBAR')));   // ley_silla_marcar con el número de la sesión (como en la base)
await db.exec(`set request.headers = '{"cf-connecting-ip":"1.2.3.4"}';`);

const SQL = leer('supabase_checadas.sql');
const SIN_COMPROBAR = SQL.slice(0, SQL.lastIndexOf('-- COMPROBAR'));
// En CRLF las dos veces: así puede llegar si se pega desde un archivo de Windows
const CRLF = reloj(SIN_COMPROBAR).replace(/\r?\n/g, '\r\n');
const fuentes = async () => (await uno(`select string_agg(prosrc, '' order by proname) s from pg_proc where proname like 'checad%' or proname = 'ley_silla_marcar_qr'`)).s;
await db.exec(CRLF);
const src1 = await fuentes();
await db.exec(CRLF);
t('pegarlo dos veces no cambia nada', src1 === await fuentes());
const comp = await uno(SQL.slice(SQL.lastIndexOf('-- COMPROBAR')));
t('COMPROBAR: 8 · 3 · true', Number(comp.funciones_8) === 8 && Number(comp.candados_3) === 3 && comp.tablas_cerradas === true,
  JSON.stringify(comp));

const tok = async (store, emp) => (await uno(`select public.sesion_abrir_($1,$2,'prueba') r`, [store, emp])).r;
let JORGE = await tok('1217', '100001');
const MARIA = await tok('1217', '100003');
const ELENA = await tok('1217', '100002');      // subgerente con Admin
const ANA = await tok('9999', '900001');        // gerente de OTRA tienda
const checar = (token, tipo, codigo, store = '1217') => r(`select public.checada_marcar($1,$2,$3,$4) r`, [store, token, tipo, codigo]);
const mias = (token, store = '1217') => r(`select public.checadas_mias($1,$2) r`, [store, token]);
const equipo = (token, desde = '2026-12-01', hasta = '2026-12-01', store = '1217') =>
  r(`select public.checadas_equipo($1,$2,$3::date,$4::date) r`, [store, token, desde, hasta]);
const generar = (token, store = '1217') => r(`select public.checador_qr_generar($1,$2) r`, [store, token]);
const valido = (token, codigo) => r(`select public.checador_qr_valido('1217',$1,$2) r`, [token, codigo]);
const lsQr = (token, codigo, periodo, accion) => r(`select public.ley_silla_marcar_qr('1217',$1,$2,$3,$4) r`, [token, codigo, periodo, accion]);
const filas = async (tabla = 'checadas') => Number((await uno(`select count(*)::int n from ${tabla}`)).n);

console.log('— 1 · El QR: solo gerencia lo genera');
t('un asesor no genera QR', (await generar(JORGE)).error === 'sin_permiso');
t('la gerente de otra tienda no genera QR de la 1217', (await generar(ANA)).error === 'sin_permiso');
t('antes de generar ninguno: no se checa', (await checar(JORGE, 'entrada', 'a'.repeat(32))).error === 'qr_invalido');
const g1 = await generar(ELENA);
t('la subgerente genera el QR v1 (código de 32)', g1.ok === true && g1.version === 1 && /^[0-9a-f]{32}$/.test(g1.codigo), JSON.stringify(g1));
const QR1 = g1.codigo;
t('el código no se guarda, solo su huella',
  (await uno(`select count(*)::int n from checador_qr where codigo_hash = $1`, [QR1])).n === 0);
t('info: v1 vigente', (await r(`select public.checador_qr_info('1217',$1) r`, [ELENA])).version === 1);
t('info: un asesor no la ve', (await r(`select public.checador_qr_info('1217',$1) r`, [JORGE])).error === 'sin_permiso');

console.log('— 2 · Quién checa: sesión personal de ESA tienda y QR vigente');
t('sin token: sin_sesion', (await checar(null, 'entrada', QR1)).error === 'sin_sesion');
t('con la llave de tienda: sin_sesion', (await checar('llave-de-tienda-prueba', 'entrada', QR1)).error === 'sin_sesion');
t('con la sesión de la 9999 en la 1217: sin_sesion', (await checar(ANA, 'entrada', QR1)).error === 'sin_sesion');
t('con la sesión de la 1217 en la 9999: sin_sesion', (await checar(JORGE, 'entrada', QR1, '9999')).error === 'sin_sesion');
t('tipo inventado: tipo_invalido', (await checar(JORGE, 'llegue_tarde', QR1)).error === 'tipo_invalido');
t('sin QR: qr_invalido', (await checar(JORGE, 'entrada', null)).error === 'qr_invalido');
t('QR inventado: qr_invalido', (await checar(JORGE, 'entrada', 'f'.repeat(32))).error === 'qr_invalido');
t('nada de eso escribió ni dejó rechazos', (await filas()) === 0 && (await filas('checadas_rechazos')) === 0);
t('¿sirve el QR? sin sesión no se pregunta', (await valido('llave-de-tienda-prueba', QR1)).error === 'sin_sesion');
t('¿sirve el QR? v1: vigente', (await valido(JORGE, QR1)).vigente === true);

console.log('— 3 · El orden');
t('comer sin haber llegado: falta_entrada', (await checar(JORGE, 'sale_comida', QR1)).error === 'falta_entrada');
t('irse sin haber llegado: falta_entrada', (await checar(JORGE, 'salida', QR1)).error === 'falta_entrada');
const e1 = await checar(JORGE, 'entrada', QR1);
t('entrada con el QR: ok', e1.ok === true, JSON.stringify(e1));
t('la hora es la del servidor', new Date(e1.hora).toISOString() === '2026-12-01T16:00:00.000Z', e1.hora);
t('queda con qué QR se checó (v1)', (await uno(`select qr_version v from checadas where empno='100001'`)).v === 1);
t('entrada otra vez: ya_checado', (await checar(JORGE, 'entrada', QR1)).error === 'ya_checado');
t('regresar sin haber salido a comer: falta_salir_comer', (await checar(JORGE, 'regresa_comida', QR1)).error === 'falta_salir_comer');

console.log('— 4 · QR nuevo: el anterior muere y su uso queda anotado');
await db.exec(`set test.ahora = '2026-12-01T20:00:00Z'`);
const g2 = await generar(ELENA);
const QR2 = g2.codigo;
t('QR v2 generado', g2.ok === true && g2.version === 2 && QR2 !== QR1);
t('¿sirve el QR? v1: ya no, y se sabe que es retirado', (await valido(JORGE, QR1)).vigente === false && (await valido(JORGE, QR1)).retirado === true);
t('con el QR viejo: qr_retirado', (await checar(JORGE, 'sale_comida', QR1)).error === 'qr_retirado');
const rech = await uno(`select empno, que, qr_version from checadas_rechazos`);
t('el intento queda anotado: quién, qué y con qué QR', rech && rech.empno === '100001' && rech.que === 'sale_comida' && rech.qr_version === 1, JSON.stringify(rech));
t('con el QR nuevo: sale a comer', (await checar(JORGE, 'sale_comida', QR2)).ok === true);
await db.exec(`set test.ahora = '2026-12-02T02:00:00Z'`);     // 20:00 en México, mismo día
t('se va con la comida abierta (olvidó el regreso): ok', (await checar(JORGE, 'salida', QR2)).ok === true);
t('regresa de comer después de irse: ya_salio', (await checar(JORGE, 'regresa_comida', QR2)).error === 'ya_salio');
t('las 3 de Jorge quedaron en el MISMO día de México',
  (await uno(`select count(*)::int n from checadas where empno='100001' and fecha='2026-12-01'`)).n === 3);

console.log('— 5 · Nadie corrige ni borra (ni el dueño de la base)');
t('UPDATE rechazado', /no se corrigen/.test(await falla(`update checadas set hora = hora - interval '1 hour'`) || ''));
t('DELETE rechazado', /no se corrigen/.test(await falla(`delete from checadas`) || ''));
t('TRUNCATE rechazado', /no se corrigen/.test(await falla(`truncate checadas`) || ''));
t('los rechazos tampoco se borran', /no se corrigen/.test(await falla(`delete from checadas_rechazos`) || ''));
t('siguen las 3 y el rechazo', (await filas()) === 3 && (await filas('checadas_rechazos')) === 1);
for (const tabla of ['checadas', 'checador_qr', 'checadas_rechazos']) {
  t(`anon no lee ${tabla} directo`, /permission denied/.test(await falla(`set role anon; select * from public.${tabla};`) || ''));
  await db.exec('reset role');
}

console.log('— 6 · Quién lee qué');
await db.exec(`set test.ahora = '2026-12-01T21:00:00Z'`);
t('María checa su entrada', (await checar(MARIA, 'entrada', QR2)).ok === true);
const mJ = await mias(JORGE), mM = await mias(MARIA);
t('Jorge lee SOLO las suyas (3)', mJ.ok === true && mJ.checadas.length === 3, JSON.stringify(mJ));
t('María lee SOLO la suya (1)', mM.ok === true && mM.checadas.length === 1 && mM.checadas[0].tipo === 'entrada');
t('sin sesión no lee', (await mias('llave-de-tienda-prueba')).error === 'sin_sesion');
t('un asesor no lee el equipo: sin_permiso', (await equipo(JORGE)).error === 'sin_permiso');
t('la gerente de otra tienda no lee el equipo', (await equipo(ANA)).error === 'sin_permiso');
const eq = await equipo(ELENA);
t('la subgerente lee al equipo (4) con su QR', eq.ok === true && eq.checadas.length === 4 && eq.checadas.every((x) => x.qr >= 1), JSON.stringify(eq));
t('y los rechazos (1)', eq.rechazos?.length === 1 && eq.rechazos[0].qr === 1);
t('rango al revés: rango_invalido', (await equipo(ELENA, '2026-12-05', '2026-12-01')).error === 'rango_invalido');
t('rango de más de una semana: rango_invalido', (await equipo(ELENA, '2026-12-01', '2026-12-20')).error === 'rango_invalido');

console.log('— 7 · Ley Silla con el QR');
await db.exec(`delete from ley_silla_marcas`);
t('sin QR vigente no sale a Ley Silla', (await lsQr(MARIA, 'f'.repeat(32), 1, 'salgo')).error === 'qr_invalido');
t('con el QR viejo: qr_retirado, anotado', (await lsQr(MARIA, QR1, 1, 'salgo')).error === 'qr_retirado'
  && (await uno(`select count(*)::int n from checadas_rechazos where que = 'ley_silla_1_salgo'`)).n === 1);
t('con el QR vigente: sale', (await lsQr(MARIA, QR2, 1, 'salgo')).ok === true);
t('la marca es de quien tiene la sesión (María)',
  (await uno(`select empno from ley_silla_marcas`)).empno === '100003');
t('y regresa con el QR', (await lsQr(MARIA, QR2, 1, 'regreso')).ok === true);
t('sin sesión: sin_sesion', (await lsQr('llave-de-tienda-prueba', QR2, 2, 'salgo')).error === 'sin_sesion');

console.log('— 8 · Paso 2: la llamada directa ya no es de la app');
const SQL2 = leer('supabase_checadas_paso2.sql');
t('ANTES del paso 2 la app sí podía llamar directo (si no, el paso 2 no probaría nada)',
  (await uno(`select has_function_privilege('anon','public.ley_silla_marcar(text,text,text,int,text)','EXECUTE') a`)).a === true);
await db.exec(SQL2.slice(0, SQL2.lastIndexOf('-- COMPROBAR')));
await db.exec(SQL2.slice(0, SQL2.lastIndexOf('-- COMPROBAR')));
const c2 = await uno(SQL2.slice(SQL2.lastIndexOf('-- COMPROBAR')));
t('COMPROBAR del paso 2: true · true', c2.directa_cerrada === true && c2.con_qr_abierta === true, JSON.stringify(c2));
t('como anon: la directa da permission denied',
  /permission denied/.test(await falla(`set role anon; select public.ley_silla_marcar('1217','x','100003',2,'salgo');`) || ''));
await db.exec('reset role');
await db.exec(`set role anon`);
const viaQr = (await uno(`select public.ley_silla_marcar_qr('1217',$1,$2,2,'salgo') r`, [MARIA, QR2])).r;
await db.exec('reset role');
t('como anon: con el QR sigue funcionando', viaQr.ok === true, JSON.stringify(viaQr));

console.log('— 9 · Un día nuevo empieza de cero');
await db.exec(`set test.ahora = '2026-12-02T16:00:00Z'`);
t('la sesión de ayer (venció a las 23:00) ya no checa', (await checar(JORGE, 'entrada', QR2)).error === 'sin_sesion');
JORGE = await tok('1217', '100001');
t('con la sesión de hoy, Jorge checa la entrada del día siguiente', (await checar(JORGE, 'entrada', QR2)).ok === true);
t('y solo ve la de hoy', (await mias(JORGE)).checadas?.length === 1);

console.log(`\n${ok} bien, ${mal} mal`);
process.exit(mal ? 1 : 0);
