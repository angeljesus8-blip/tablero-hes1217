/* ============================================================
   Auditoría DESDE FUERA (30-nov-2026)
   ============================================================
   Hace lo que haría cualquiera con la clave publicable (viene en el HTML) y el
   repo (es público): llama a cada función y lee cada tabla SIN la llave de la
   tienda, y falla si algo devuelve datos.

     node pruebas/auditoria_desde_fuera.mjs            → informe; sale 1 si hay fugas, 2 si no hay red
   La corre verificar.py en cada commit (sin red: aviso, no falla).

   Por qué existe: el 30-nov-2026 una revisión así, hecha a mano, encontró en
   minutos trece lecturas abiertas que dos meses de pruebas no vieron. Las pruebas
   usan un Supabase SIMULADO: comprueban que la app funcione, no que el servidor
   le niegue los datos a un extraño. Esto sí.

   SEGURA a propósito:
     · Las funciones se llaman con GET: PostgREST las corre en una transacción de
       SOLO LECTURA. Si una abierta escribe, falla sin escribir (error 25006) y se
       cuenta aparte («escribe: la vigila la regla del candado»).
     · A las que reciben p_token se les manda una llave FALSA: así no suman al
       contador candado_sin_token y se prueba que una llave mala no abre nada.
       (Que «sin llave» tampoco abra lo garantiza candado_ok_, paso 2.)
     · Solo se imprime nombre, código y tamaño. Nunca el contenido.
   ============================================================ */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const idx = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
const SB_URL = (idx.match(/https:\/\/[a-z0-9]+\.supabase\.co/) || [])[0];
const SB_KEY = (idx.match(/sb_publishable_[A-Za-z0-9_-]+/) || [])[0];
const TIENDA = '1217';
if (!SB_URL || !SB_KEY) { console.log('auditoría: no encontré la URL o la clave publicable en index.html'); process.exit(2); }

// Pendientes de la Fase 3c (se leen de verificar.py para no tener dos listas)
const ver = fs.readFileSync(path.join(RAIZ, 'verificar.py'), 'utf8');
const PEND = new Set(((ver.match(/SIN_LLAVE_PENDIENTE_3C\s*=\s*\(([\s\S]*?)\)/) || [])[1] || '').match(/'(\w+)'/g)?.map((s) => s.slice(1, -1)) || []);

// ── 1 · Qué hay que probar: funciones y tablas de los .sql del repo + lo que llaman las pantallas ──
const sqls = fs.readdirSync(RAIZ).filter((f) => /^supabase_.*\.sql$/.test(f)).map((f) => fs.readFileSync(path.join(RAIZ, f), 'utf8').replace(/--[^\n]*/g, ''));
const firmas = new Map();          // nombre → [ [ {nombre, tipo, opcional} ] ]
const tablas = new Set();
function parametros(txt) {
  const out = []; let prof = 0, cur = '';
  for (const ch of txt) { if (ch === '(') prof++; if (ch === ')') prof--; if (ch === ',' && prof === 0) { out.push(cur); cur = ''; } else cur += ch; }
  if (cur.trim()) out.push(cur);
  return out.map((p) => p.trim()).filter(Boolean).map((p) => {
    const m = /^(?:(?:IN|INOUT)\s+)?(\w+)\s+(.+?)(\s+(DEFAULT|=)\s+.*)?$/is.exec(p);
    return m ? { nombre: m[1], tipo: m[2].trim().toLowerCase(), opcional: !!m[3] } : null;
  }).filter((p) => p && !/^out$/i.test(p.nombre));
}
for (const s of sqls) {
  const re = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.(\w+)\s*\(/gi; let m;
  while ((m = re.exec(s))) {
    let i = re.lastIndex, prof = 1, j = i;
    while (j < s.length && prof > 0) { if (s[j] === '(') prof++; if (s[j] === ')') prof--; j++; }
    const lista = firmas.get(m[1]) || []; lista.push(parametros(s.slice(i, j - 1))); firmas.set(m[1], lista);
  }
  for (const t of s.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.(\w+)/gi)) tablas.add(t[1]);
}
for (const f of fs.readdirSync(RAIZ).filter((x) => x.endsWith('.html'))) {
  for (const m of fs.readFileSync(path.join(RAIZ, f), 'utf8').matchAll(/(?:sb\.rpc|sbCallRaw|sbCallCS|sbCall|sbLeerMotivo|sbLeer|sbRpc|sbEscribir)\(\s*'(\w+)'/g))
    if (!firmas.has(m[1])) firmas.set(m[1], [[{ nombre: 'p_store', tipo: 'text', opcional: false }]]);
}
// Las de supabase_lecturas_con_llave.sql se crean con SQL dinámico: llevan p_token aunque el .sql viejo no lo diga
const conLlave = new Set(((fs.readFileSync(path.join(RAIZ, 'supabase_lecturas_con_llave.sql'), 'utf8').match(/ARRAY\[([\s\S]*?)\]/) || [])[1] || '').match(/'(\w+)'/g)?.map((s) => s.slice(1, -1)) || []);

const hoy = new Date().toISOString().slice(0, 10);
function valor(p) {
  const n = p.nombre, t = p.tipo;
  if (/^p_store/.test(n)) return TIENDA;
  if (n === 'p_token') return 'llave-falsa-de-auditoria';
  if (/\[\]$/.test(t)) return '{}';
  if (/^(int|integer|bigint|smallint|numeric|real|double)/.test(t)) return '1';
  if (/^date/.test(t)) return hoy;
  if (/^timestamp/.test(t)) return new Date().toISOString();
  if (/^bool/.test(t)) return 'false';
  if (/^jsonb?/.test(t)) return '{}';
  if (/^uuid/.test(t)) return '00000000-0000-0000-0000-000000000000';
  if (/empno|pin|numero/.test(n)) return '100001';
  return 'x';
}

// ¿La respuesta trae DATOS? (cualquier lista con algo, o un texto/número fuera de los campos de estado)
const ESTADO = new Set(['ok', 'error', 'mensaje', 'message', 'code', 'hint', 'details', 'quedan', 'hasta']);
function traeDatos(x, clave) {
  if (x === null || x === undefined || x === false || x === '') return false;
  if (Array.isArray(x)) return x.length > 0;
  if (typeof x === 'object') return Object.entries(x).some(([k, v]) => !ESTADO.has(k) && traeDatos(v, k));
  return !ESTADO.has(clave);
}

async function pedir(url) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(url, { headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY }, signal: ctl.signal });
    const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch (e) { j = txt; }   // un texto plano también se evalúa
    return { st: r.status, bytes: txt.length, j };
  } finally { clearTimeout(t); }
}

// ── 2 · Probar ──
const fugas = [], pendientes = [], escriben = [], sinProbar = [];
let cerradas = 0;
try { await pedir(SB_URL + '/rest/v1/rpc/admin_de?p_store_id=' + TIENDA); }
catch (e) { console.log('auditoría: sin red (' + e.message + '); no se pudo revisar'); process.exit(2); }

const nombres = [...firmas.keys()].sort();
async function probarFuncion(fn) {
  let ultimo = null;
  for (const sig of firmas.get(fn)) {
    const ps = sig.filter((p) => !p.opcional || p.nombre === 'p_token');
    if (conLlave.has(fn) && !ps.some((p) => p.nombre === 'p_token')) ps.push({ nombre: 'p_token', tipo: 'text' });
    const q = ps.map((p) => encodeURIComponent(p.nombre) + '=' + encodeURIComponent(valor(p))).join('&');
    const r = await pedir(SB_URL + '/rest/v1/rpc/' + fn + (q ? '?' + q : ''));
    ultimo = r;
    if (r.st === 404 || (r.j && r.j.code === 'PGRST202')) continue;   // esa firma no es la vigente: se prueba la siguiente
    break;
  }
  const r = ultimo, cod = r.j && r.j.code;
  if (r.st === 401 || r.st === 403 || cod === '42501') { cerradas++; return; }
  if (cod === '25006') { escriben.push(fn); return; }
  if (r.st === 404 || cod === 'PGRST202') { sinProbar.push(fn); return; }
  if (r.st >= 400) { cerradas++; return; }             // otro error: no devolvió datos
  if (!traeDatos(r.j)) { cerradas++; return; }
  (PEND.has(fn) ? pendientes : fugas).push(fn + ' (' + r.bytes + ' bytes)');
}
async function probarTabla(t) {
  const r = await pedir(SB_URL + '/rest/v1/' + t + '?select=*&limit=1');
  if (r.st === 200 && Array.isArray(r.j) && r.j.length) fugas.push('TABLA ' + t + ' se lee sin llave');
  else cerradas++;
}
const tareas = [...nombres.map((n) => () => probarFuncion(n)), ...[...tablas].sort().map((t) => () => probarTabla(t))];
const total = tareas.length;
while (tareas.length) await Promise.all(tareas.splice(0, 8).map((f) => f()));

// ── 3 · Informe (sin contenido) ──
console.log('auditoría desde fuera: ' + total + ' revisadas (' + nombres.length + ' funciones, ' + tablas.size + ' tablas) · ' + cerradas + ' no dan nada');
if (escriben.length) console.log('  escriben (no se prueban sin llave; las vigila la regla del candado): ' + escriben.length);
if (sinProbar.length) console.log('  sin probar (ninguna firma del repo coincide con la de la base): ' + sinProbar.join(', '));
if (pendientes.length) console.log('  PENDIENTES 3c (dan datos sin llave): ' + pendientes.join(', '));
if (fugas.length) { console.log('  FUGAS — dan datos SIN llave: ' + fugas.join(', ')); process.exit(1); }
process.exit(0);
