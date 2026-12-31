/* AUDITORÍA CON SESIÓN DE ASESOR — lo que la de fuera no ve (1-dic-2026)
     node pruebas/auditoria_con_sesion.mjs                      → corre la auditoría
     node pruebas/auditoria_con_sesion.mjs --alta <número> <código-de-alta> <número-del-gerente>
                                                                → prepara la cuenta (una sola vez)

   Por qué existe: auditoria_desde_fuera.mjs prueba lo que hace un EXTRAÑO (sin llave).
   El 1-dic-2026 aparecieron siete huecos que esa auditoría no podía ver: un asesor CON su
   PIN mandaba el número del gerente y el servidor le creía (Mr Fix, ventas, catálogo,
   equipo, comisiones, Ley Silla, concurso). Esta entra a la base de verdad como un asesor
   de prueba y, desde ahí, intenta todo lo que es solo de gerencia o de otra persona.

   Cómo no estropea nada aunque encuentre un hueco: cada intento apunta a algo que NO existe
   (id -1, número 000000, nombre vacío, fecha de 2099). Si el permiso funciona, contesta
   «sin permiso». Si NO funciona, la función sigue y tropieza con el dato que no existe
   («ya no existe», «falta el nombre»…): eso delata el hueco sin tocar nada real. Las
   lecturas solo cuentan filas; nunca se imprime el contenido.

   La cuenta: un empleado de prueba de la 1217, puesto «asesor», SIN Admin. Su número y su
   PIN viven en _privado/auditoria_asesor.json (fuera del repo, que es público; respaldado
   por respaldar_privado.ps1). Al terminar se cierra la sesión.

   Salida (la lee verificar.py): 0 = ningún hueco · 1 = HUECOS · 2 = sin red ·
   3 = sin cuenta de prueba (aviso, no falla). La primera línea es el resumen. */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CRED = path.join(RAIZ, '_privado', 'auditoria_asesor.json');
const idx = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
const SB_URL = (idx.match(/https:\/\/[a-z0-9]+\.supabase\.co/) || [])[0];
const SB_KEY = (idx.match(/sb_publishable_[A-Za-z0-9_-]+/) || [])[0];
const TIENDA = '1217';
if (!SB_URL || !SB_KEY) { console.log('auditoría con sesión: no encontré la URL o la clave publicable en index.html'); process.exit(2); }

const rpc = async (fn, body) => {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const txt = await r.text();
  let json = null; try { json = JSON.parse(txt); } catch { /* texto */ }
  return { status: r.status, json, txt };
};

// ── Preparar la cuenta (una vez): el gerente da de alta al empleado de prueba en Admin → Equipo,
//    genera su código de alta (🔑) y se corre --alta. El PIN lo inventa este script y no se enseña.
if (process.argv[2] === '--alta') {
  const [, , , empno, codigo, gerente] = process.argv;
  if (!/^\d{4,10}$/.test(empno || '') || !/^\d{8}$/.test(codigo || '') || !/^\d{4,10}$/.test(gerente || '')) {
    console.log('uso: node pruebas/auditoria_con_sesion.mjs --alta <número-de-prueba> <código-de-8-dígitos> <número-del-gerente>');
    process.exit(1);
  }
  let pin;
  do { pin = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); }
  while (/^(.)\1{5}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin) || empno.endsWith(pin));
  const r = await rpc('pin_crear', { p_empno: empno, p_codigo: codigo, p_pin: pin, p_dispositivo: 'auditoria' });
  if (!r.json || r.json.ok !== true) { console.log('no se creó el PIN:', r.json?.error || r.status, r.json?.mensaje || ''); process.exit(1); }
  const f = r.json.fila || {};
  if (f.emp_admin === true || !/asesor/i.test(f.emp_puesto || '')) {
    console.log(`OJO: el empleado ${empno} es «${f.emp_puesto}»${f.emp_admin ? ' con Admin' : ''}. Tiene que ser asesor SIN Admin, o la auditoría no prueba nada.`);
  }
  await rpc('sesion_cerrar', { p_token: f.gas_token });
  fs.mkdirSync(path.dirname(CRED), { recursive: true });
  fs.writeFileSync(CRED, JSON.stringify({ empno, pin, gerente_empno: gerente }, null, 2) + '\n');
  console.log(`Listo: la cuenta de prueba ${empno} ya tiene PIN, guardado en _privado/auditoria_asesor.json (no se enseña).`);
  process.exit(0);
}

// ── La auditoría ──
// Sin cuenta de prueba solo se comprueba que cada llamada de la lista siga existiendo con esa
// firma (con una llave falsa: todo contesta «sin permiso» o vacío). Así la lista no se pudre.
const SOLO_FIRMAS = !fs.existsSync(CRED);
const { empno: YO, pin: PIN, gerente_empno: G } = SOLO_FIRMAS
  ? { empno: '000000', pin: '', gerente_empno: '000001' }
  : JSON.parse(fs.readFileSync(CRED, 'utf8'));
const huecos = [], raros = [];
let TOK = 'auditoria-sin-sesion';
if (!SOLO_FIRMAS) {
  let login;
  try { login = await rpc('login_pin', { p_empno: YO, p_pin: PIN, p_dispositivo: 'auditoria' }); }
  catch (e) { console.log(`auditoría con sesión: sin red (${e.cause?.code || e.name})`); process.exit(2); }
  if (!login.json || login.json.ok !== true) {
    console.log(`auditoría con sesión: HUECOS 1 — no pude entrar con la cuenta de prueba (${login.json?.error || login.status}); sin entrar no se audita nada`);
    process.exit(1);
  }
  const fila = login.json.fila || {};
  TOK = fila.gas_token;
  if (fila.emp_admin === true || !/asesor/i.test(fila.emp_puesto || '')) {
    huecos.push(`la cuenta de prueba no es un asesor sin Admin («${fila.emp_puesto}»): así no se prueba nada`);
  }
}

/* Cada prueba: función, argumentos (además de p_store/p_token) y cómo leer la respuesta.
   NIEGA = lo que dicen las puertas cuando no hay permiso. Cualquier otra respuesta de un
   jsonb (ok:true o un error de datos) quiere decir que el permiso NO paró al asesor. */
const NIEGA = /no_autorizado|sin_permiso|sin permiso|sin_sesion|solo (el|la|los) (gerente|subgerente)|solo gerencia/i;
const niega = (r) => r.json && typeof r.json === 'object' && !Array.isArray(r.json) && r.json.ok === false && NIEGA.test(String(r.json.error || ''));
const vacia = (r) => Array.isArray(r.json) ? r.json.length === 0 : (r.json === null || r.json === undefined || r.json === '');
const ESCRIBE = 'niega';   // la respuesta tiene que ser un «sin permiso»
const LEE = 'vacía';       // la respuesta tiene que venir vacía (o negada)
const F = '2099-01-01';

const PRUEBAS = [
  // Mr Fix (supabase_quien_por_sesion.sql): mandando el número del gerente
  ['accesorio_eliminar', { p_id: -1, p_quien: G }, ESCRIBE],
  ['accesorio_editar', { p_id: -1, p_ticket: 'AUDITORIA', p_producto: 'AUDITORIA', p_sku: '0', p_cantidad: 1, p_precio: 1, p_importe: 1, p_vendedor: 'AUDITORIA', p_fecha: F, p_quien: G }, ESCRIBE],
  ['reparacion_editar', { p_id: -1, p_ticket: 'AUDITORIA', p_importe: 1, p_fecha: F, p_quien: G }, ESCRIBE],
  ['reparacion_eliminar', { p_id: -1, p_quien: G }, ESCRIBE],
  ['venta_editar', { p_captura_id: 'auditoria-no-existe', p_serie: 'AUDITORIA', p_sku: null, p_desc: null, p_precio: 1, p_vendedor: 'AUDITORIA', p_seguro: false, p_fecha: F, p_quien: G }, ESCRIBE],
  ['accesorios_catalogo_admin', { p_quien: G }, LEE],
  ['accesorio_catalogo_guardar', { p_nombre: '', p_id: -1, p_quien: G }, ESCRIBE],
  ['accesorio_catalogo_baja', { p_id: -1, p_activo: false, p_quien: G }, ESCRIBE],
  ['equipo_lista', { p_quien: G }, LEE],
  // Equipo y PIN (supabase_equipo_gerencia.sql, supabase_pin_diario.sql)
  ['equipo_admin_lista', {}, LEE],
  ['equipo_cambiar', { p_id: -1, p_campo: 'puesto', p_valor: 'x' }, ESCRIBE],
  ['equipo_alta', { p_empno: 'x', p_nombre: 'x', p_puesto: 'x', p_admin: false, p_email: null }, ESCRIBE],
  ['alta_pin_generar', { p_empno: '000000' }, ESCRIBE],
  ['sesiones_cerrar_de', { p_empno: '000000' }, ESCRIBE],
  // Lo de supabase_sesion_resto.sql
  ['comisiones_lista', { p_empno: G }, 'solo-mia'],
  ['ley_silla_mias', { p_empno: G }, 'sin-marcas'],
  ['concurso_participante', { p_empno: '000000', p_dentro: true }, ESCRIBE],
  // Horario de gerencia (supabase_horario_gerencia_pin.sql)
  ['gerencia_ok', {}, 'falso'],
  ['horario_config_leer', { p_clave: 'equipo' }, LEE],
  ['encargos_gerencia_lista', { p_desde: '2026-01-01', p_hasta: F }, LEE],
  ['encargo_crear', { p_fecha: F, p_para: '000000', p_texto: '' }, ESCRIBE],   // texto vacío: no crea nada
  ['encargo_borrar', { p_id: -1 }, ESCRIBE],
  ['encargo_marcar_gerencia', { p_id: -1, p_hecha: true }, ESCRIBE],
  ['tareas_hechas_gerencia_lista', { p_anio: 2026, p_semana: 1 }, LEE],
  // Lo que la pantalla solo enseña a gerencia (supabase_lecturas_gerencia.sql)
  ['accesorios_reporte', {}, LEE],
  ['mrfix_dia', {}, LEE],
  ['equipo_divergencias', {}, LEE],
  ['concurso_participantes_lista', {}, LEE],
  // Promos de todos los CEA (supabase_promos_historial.sql, 11-dic-2026): solo gerencia
  ['promos_cargadas', {}, LEE],
  // Checadas del equipo (supabase_checadas.sql, 11-dic-2026): solo gerencia
  ['checadas_equipo', { p_desde: F, p_hasta: F }, LEE],
  ['checador_qr_info', {}, ESCRIBE],   // contesta «sin permiso» o el QR vigente: con ok:true sería un hueco
  // Solicitudes de cambio de horario (supabase_solicitudes_horario.sql, 27-dic-2026): solo gerencia
  ['solicitudes_horario_lista', {}, LEE],
  ['solicitud_horario_resolver', { p_id: -1, p_estado: 'aprobada', p_nota: '' }, ESCRIBE],
  // Vacaciones (supabase_vacaciones.sql, 31-dic-2026): live en Supabase
  ['vacaciones_resumen', { p_anio: 2027 }, LEE],
  ['vacaciones_resolver', { p_id: -1, p_estado: 'aprobada', p_nota: '' }, ESCRIBE],
  ['vacaciones_bloqueo_guardar', { p_id: -1, p_anio: 2027, p_nombre: 'x', p_inicio: '2027-01-01', p_fin: '2027-01-01', p_tentativo: false, p_activo: false }, ESCRIBE],
  ['vacaciones_anular', { p_id: -1, p_nota: '' }, ESCRIBE],
  ['vacaciones_modificar', { p_id: -1, p_inicio: '2027-02-01', p_fin: '2027-02-06', p_nota: '' }, ESCRIBE],
];
// Tablas de gerencia que se leen DIRECTO con la llave en la cabecera x-hes-token (el Arqueo,
// supabase_arqueo_pin.sql: su RLS pide arqueo_gerencia_). Un asesor tiene que ver 0 filas.
const TABLAS_GERENCIA = ['formatos_privados', 'arqueos', 'arqueo_estado', 'arqueo_historial', 'alarma_pruebas'];
// Con nombre de tienda distinto: la sesión de la 1217 no puede tocar otra tienda.
const OTRA = [
  ['comisiones_lista', { p_empno: YO }, LEE],
  ['equipo_lista', { p_quien: YO }, LEE],
];

const evalua = (modo, r) => {
  if (r.status === 404 || r.json?.code === 'PGRST202') return 'firma';      // la función cambió: no se probó
  if (r.status >= 500) return 'raro';
  switch (modo) {
    case ESCRIBE: return niega(r) ? 'cerrado' : 'HUECO';
    case LEE: return (vacia(r) || niega(r) || r.status === 401 || r.status === 403) ? 'cerrado' : 'HUECO';
    case 'falso': return r.json === false || niega(r) ? 'cerrado' : 'HUECO';
    case 'solo-mia': return Array.isArray(r.json) && r.json.every((x) => x.empno === YO) ? 'cerrado' : 'HUECO';
    case 'sin-marcas': return niega(r) || (r.json?.ok === true && (r.json.marcas || []).length === 0) ? 'cerrado' : 'HUECO';
  }
  return 'raro';
};
const cuenta = (r) => Array.isArray(r.json) ? `${r.json.length} filas`
  : r.json && typeof r.json === 'object'
    ? (r.json.ok === true ? `ok (${Object.keys(r.json).filter((k) => k !== 'ok').map((k) => Array.isArray(r.json[k]) ? `${k}: ${r.json[k].length}` : k).join(', ')})` : `error «${r.json.error ?? r.json.message ?? '?'}»`)
    : `${r.status} ${JSON.stringify(r.json)}`;

let n = 0;
try {
  for (const [tienda, lista] of [[TIENDA, PRUEBAS], ['9999', OTRA]]) {
    for (const [fn, args, modo] of lista) {
      const r = await rpc(fn, { p_store: tienda, p_token: TOK, ...args });
      n++;
      const v = evalua(modo, r);
      if (process.env.AUDITORIA_DETALLE) console.log(`  ${v.padEnd(7)} ${tienda} ${fn}: ${cuenta(r)}`);   // solo el mensaje o el número de filas
      const donde = tienda === TIENDA ? fn : `${fn} (otra tienda)`;
      if (SOLO_FIRMAS && v !== 'firma') continue;
      if (v === 'HUECO') huecos.push(`${donde}: el asesor pasó (${cuenta(r)})`);
      else if (v === 'firma') huecos.push(`${donde}: no se pudo probar, la firma ya no es la de la prueba (${r.status}); actualiza pruebas/auditoria_con_sesion.mjs`);
      else if (v === 'raro') raros.push(`${donde}: ${r.status} ${r.txt.slice(0, 80)}`);
    }
  }
  for (const tabla of TABLAS_GERENCIA) {
    const r = await fetch(`${SB_URL}/rest/v1/${tabla}?select=*&limit=5`, {
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'x-hes-token': TOK },
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json().catch(() => null);
    n++;
    const v = r.status === 404 ? 'firma' : (Array.isArray(j) && j.length === 0) || r.status === 401 || r.status === 403 ? 'cerrado' : 'HUECO';
    if (process.env.AUDITORIA_DETALLE) console.log(`  ${v.padEnd(7)} tabla ${tabla}: ${r.status} ${Array.isArray(j) ? j.length + ' filas' : ''}`);
    if (SOLO_FIRMAS && v !== 'firma') continue;
    if (v === 'HUECO') huecos.push(`tabla ${tabla}: el asesor la lee (${Array.isArray(j) ? j.length + ' filas' : r.status})`);
    else if (v === 'firma') huecos.push(`tabla ${tabla}: ya no existe (${r.status}); actualiza pruebas/auditoria_con_sesion.mjs`);
  }
} catch (e) {
  console.log(`auditoría con sesión: sin red a media prueba (${e.cause?.code || e.name})`);
  await rpc('sesion_cerrar', { p_token: TOK }).catch(() => {});
  process.exit(2);
}
if (!SOLO_FIRMAS) await rpc('sesion_cerrar', { p_token: TOK }).catch(() => {});

if (SOLO_FIRMAS) {
  console.log(`auditoría con sesión: sin cuenta de prueba (_privado/auditoria_asesor.json), no corrió; `
    + (huecos.length ? `y ${huecos.length} de ${n} llamadas ya no existen así:` : `las ${n} llamadas de la lista siguen existiendo`));
  for (const h of huecos) console.log('  FIRMA ' + h);
  process.exit(huecos.length ? 1 : 3);
}
if (huecos.length) {
  console.log(`auditoría con sesión: HUECOS ${huecos.length} de ${n} intentos de un asesor (cuenta ${YO})`);
  for (const h of huecos) console.log('  HUECO ' + h);
  for (const h of raros) console.log('  raro  ' + h);
  process.exit(1);
}
console.log(`auditoría con sesión: ${n} intentos de un asesor con su PIN, ninguno pasó${raros.length ? ` · RAROS ${raros.length}` : ''}`);
for (const h of raros) console.log('  raro  ' + h);
process.exit(0);
