/* ============================================================
   El menú: la tarjeta «Arqueo y alarmas» es solo de gerencia (30-nov-2026)
   ============================================================
   Corre en cada commit desde `verificar.py`.

   La app de arqueo de fondos y prueba quincenal de alarmas vive aparte
   (Cloudflare) y la deja entrar `admin_de` en el servidor. La tarjeta sigue
   el MISMO criterio que Admin (`soloGerente`: rol gerente o ficha con admin),
   para no enseñarle a nadie una puerta que luego no abre, ni esconderla a quien
   sí entra. Se comprueba también que abra en otra pestaña (ext) y con noopener.
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const cards = html.match(/const CARDS = \[[\s\S]*?\n\];/);
const render = html.match(/function renderMenuCards\([\s\S]*?\n\}/);
if (!cards || !render) {
  console.log('menú arqueo: no encontré CARDS o renderMenuCards() en index.html — ¿se renombró?');
  process.exit(1);
}

function pinta(rol, ficha) {
  const salida = { innerHTML: '' };
  const caja = {
    console,
    document: { getElementById: (id) => (id === 'menuCards' ? salida : null) },
    localStorage: { getItem: (k) => (k === 'hes1217_empleado' && ficha ? JSON.stringify(ficha) : null) },
  };
  vm.createContext(caja);
  vm.runInContext(cards[0] + '\n' + render[0] + '\n;renderMenuCards(' + JSON.stringify(rol) + ');', caja, { filename: 'index-trozo.js' });
  return salida.innerHTML;
}
const URL_ARQUEO = 'https://arqueo-hes1217.ventas-semanales.workers.dev';
const tiene = (h) => h.includes(URL_ARQUEO);

let mal = 0;
const t = (n, c) => { if (!c) { mal++; console.log('  MAL ', n); } };

// Fichas de mentira: este repo es público.
t('el asesor NO ve la tarjeta', !tiene(pinta('asesor', { empno: '1000004', nombre: 'Jorge Medina Rejón', admin: false, puesto: 'asesor' })));
t('el asesor sin ficha NO la ve', !tiene(pinta('asesor', null)));
t('el gerente (con su correo) SÍ la ve', tiene(pinta('gerente', null)));
t('el subgerente (ficha con admin) SÍ la ve', tiene(pinta('asesor', { empno: '1000002', nombre: 'Elena Navarro Gálvez', admin: true, puesto: 'subgerente' })));
t('una ficha sin admin NO la ve aunque diga «subgerente» (el servidor tampoco la dejaría entrar)', !tiene(pinta('asesor', { empno: '1000003', nombre: 'María Fuentes Bravo', admin: false, puesto: 'subgerente' })));
const g = pinta('gerente', null);
const enlace = (g.match(new RegExp('<a [^>]*href="' + URL_ARQUEO.replace(/[.]/g, '\\.') + '"[^>]*>')) || [''])[0];
t('abre en otra pestaña y con noopener', /target="_blank"/.test(enlace) && /rel="noopener"/.test(enlace));
t('lleva su icono 3D (iconos/arqueo.png) y el emoji de respaldo', g.includes('./iconos/arqueo.png') && g.includes('💵'));
t('el icono existe en el repo', fs.existsSync(path.join(__dirname, '..', 'iconos', 'arqueo.png')));

t('la tarjeta lleva la marca de traspaso', /data-traspaso="1"/.test(enlace));

/* 1-dic-2026: Admin va SIEMPRE al final del menú, vea quien vea más o menos tarjetas. */
const ultimaEs = (h) => { const hs = [...h.matchAll(/<a [^>]*href="([^"]+)"/g)].map(m => m[1]); return hs[hs.length - 1]; };
t('gerente: Admin es la última tarjeta', ultimaEs(g) === 'admin.html');
t('subgerente (ve también Ventas semanales): Admin es la última tarjeta',
  ultimaEs(pinta('asesor', { empno: '1000002', nombre: 'Elena Navarro Gálvez', admin: true, puesto: 'subgerente' })) === 'admin.html');

/* Fase 4 (30-nov-2026): al tocarla se pide un código de un solo uso con la llave de la sesión y el arqueo se abre con #c=código.
   La pestaña se abre ANTES de esperar al servidor (si no, el teléfono la bloquea). Se corre la función REAL de index.html. */
const fn = html.match(/async function abrirConTraspaso\([\s\S]*?\n\}/);
t('existe abrirConTraspaso() en index.html', !!fn);
async function traspaso({ store, respuesta, bloqueada }) {
  const pasos = [], llamadas = [];
  const ventana = { location: { href: 'about:blank' }, opener: {} };
  const caja = {
    console: { warn: () => {} },
    localStorage: { getItem: (k) => (k === 'hes1217_store' ? JSON.stringify(store) : null) },
    window: { open: (u, d) => { pasos.push('abre:' + u + ':' + d); return bloqueada ? null : ventana; } },
    location: { href: 'tablero' },
    sb: { rpc: async (n, a) => { pasos.push('rpc'); llamadas.push({ n, a }); return respuesta; } },
    initSB: () => true,
  };
  vm.createContext(caja);
  vm.runInContext(fn[0] + '\n;globalThis.__p = abrirConTraspaso(' + JSON.stringify(URL_ARQUEO) + ');', caja);
  await caja.__p;
  return { pasos, llamadas, ventana, caja };
}
const TOK = 'S' + '7'.repeat(64), COD = 'ab'.repeat(16);
(async () => {
  if (fn) {
    let r = await traspaso({ store: { store_id: '1217', gas_token: TOK }, respuesta: { data: { ok: true, codigo: COD } } });
    t('abre la pestaña ANTES de esperar al servidor', r.pasos[0] === 'abre:about:blank:_blank' && r.pasos[1] === 'rpc');
    t('pide el código con la tienda y la llave de su sesión', r.llamadas[0] && r.llamadas[0].n === 'traspaso_crear' && r.llamadas[0].a.p_store === '1217' && r.llamadas[0].a.p_token === TOK);
    t('y abre el arqueo con #c=código (la llave no va en el enlace)', r.ventana.location.href === URL_ARQUEO + '#c=' + COD && !r.ventana.location.href.includes(TOK));
    t('la pestaña nueva no puede tocar al tablero (opener = null)', r.ventana.opener === null);
    r = await traspaso({ store: { store_id: '1217', gas_token: TOK }, respuesta: { data: { ok: false, error: 'sin_permiso' } } });
    t('si el servidor dice que no, abre el arqueo sin código (pide número y PIN)', r.ventana.location.href === URL_ARQUEO);
    r = await traspaso({ store: { store_id: '1217', gas_token: 'llave-vieja-de-tienda' }, respuesta: null });
    t('sin sesión de PIN válida ni pregunta', r.llamadas.length === 0 && r.ventana.location.href === URL_ARQUEO);
    r = await traspaso({ store: { store_id: '1217', gas_token: TOK }, respuesta: { data: { ok: true, codigo: '"><script>' } } });
    t('un código con forma rara no se pega al enlace', r.ventana.location.href === URL_ARQUEO);
    r = await traspaso({ store: { store_id: '1217', gas_token: TOK }, respuesta: { data: { ok: true, codigo: COD } }, bloqueada: true });
    t('si el teléfono bloquea la pestaña, abre en la misma', r.caja.location.href === URL_ARQUEO + '#c=' + COD);
  }
  if (mal) { console.log('menú arqueo: ' + mal + ' falla(s)'); process.exit(1); }
  console.log('menú arqueo: la tarjeta solo la ve gerencia, abre aparte y con su icono; entra con un código de un solo uso, nunca con la llave (18 casos)');
})();
