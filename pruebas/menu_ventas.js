/* ============================================================
   El menú: la tarjeta «Ventas semanales» (30-nov-2026)
   ============================================================
   Corre en cada commit desde `verificar.py`.

   La ven gerente, subgerente y fieldmaster, por PUESTO y no por `admin`
   (el fieldmaster no administra nada). El asesor no la ve. Quien entra de
   verdad lo decide Cloudflare Access por correo; la tarjeta solo enseña la
   puerta a quien la tiene abierta. Se corre el CARDS y el renderMenuCards
   REALES de index.html.
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const cards = html.match(/const CARDS = \[[\s\S]*?\n\];/);
const render = html.match(/function renderMenuCards\([\s\S]*?\n\}/);
if (!cards || !render) {
  console.log('menú ventas: no encontré CARDS o renderMenuCards() en index.html — ¿se renombró?');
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
const URL_VENTAS = 'https://ventas-semanales.ventas-semanales.workers.dev';
const tiene = (h) => h.includes(URL_VENTAS);
// Fichas de mentira: este repo es público.
const ficha = (puesto, admin) => ({ empno: '1000009', nombre: 'Jorge Medina Rejón', admin: !!admin, puesto });

let mal = 0;
const t = (n, c) => { if (!c) { mal++; console.log('  MAL ', n); } };

t('el gerente (con su correo, sin ficha) SÍ la ve', tiene(pinta('gerente', null)));
t('gerente con ficha SÍ la ve', tiene(pinta('asesor', ficha('Gerente de Tienda'))));
t('subgerente SIN admin SÍ la ve (va por puesto)', tiene(pinta('asesor', ficha('Subgerente de Tienda'))));
t('subgerente como lo escribe Sonar SÍ la ve', tiene(pinta('asesor', ficha('SUBGERENTE TIENDA RS'))));
t('fieldmaster SÍ la ve', tiene(pinta('asesor', ficha('Fieldmaster'))));
t('«Field Master» con espacio SÍ la ve', tiene(pinta('asesor', ficha('Field Master'))));
t('el asesor NO la ve', !tiene(pinta('asesor', ficha('Asesor de Ventas'))));
t('el asesor con admin marcado NO la ve (manda el puesto)', !tiene(pinta('asesor', ficha('Asesor', true))));
t('sin ficha NO la ve', !tiene(pinta('asesor', null)));
t('ficha sin puesto NO la ve', !tiene(pinta('asesor', ficha(''))));
// Cebo: «gerente» en medio del texto no cuenta; se compara por el principio.
t('«Asesor apoyo gerente» NO la ve', !tiene(pinta('asesor', ficha('Asesor apoyo gerente'))));

const g = pinta('gerente', null);
const enlace = (g.match(new RegExp('<a [^>]*href="' + URL_VENTAS.replace(/[.]/g, '\\.') + '"[^>]*>')) || [''])[0];
t('abre en otra pestaña y con noopener', /target="_blank"/.test(enlace) && /rel="noopener"/.test(enlace));
t('lleva SU marca de traspaso («ventas», no la del Arqueo)', /data-traspaso="ventas"/.test(enlace));
t('lleva su icono 3D (iconos/ventas.png) y el emoji de respaldo', g.includes('./iconos/ventas.png') && g.includes('📈'));
t('el icono existe en el repo', fs.existsSync(path.join(__dirname, '..', 'iconos', 'ventas.png')));
t('…y está en el precache del sw', /'\.\/iconos\/ventas\.png'/.test(fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8')));
t('una tarjeta sin img no pide ./iconos/ vacío', !g.includes('./iconos/"'));
// El Arqueo sigue con la suya.
const enlaceArq = (g.match(/<a [^>]*href="https:\/\/arqueo-hes1217[^"]*"[^>]*>/) || [''])[0];
t('el Arqueo conserva data-traspaso="1" y su icono', /data-traspaso="1"/.test(enlaceArq) && g.includes('./iconos/arqueo.png'));

/* Al tocarla: la función REAL abrirConTraspaso con el nombre que le da el clic (TRASPASO_RPC). */
const fn = html.match(/async function abrirConTraspaso\([\s\S]*?\n\}/);
const mapa = html.match(/const TRASPASO_RPC = \{[^}]*\};/);
t('existen abrirConTraspaso() y TRASPASO_RPC', !!fn && !!mapa);
const TOK = 'S' + '7'.repeat(64), COD = 'cd'.repeat(16);
(async () => {
  if (fn && mapa) {
    const llamadas = [];
    const ventana = { location: { href: 'about:blank' }, opener: {} };
    const caja = {
      console: { warn: () => {} },
      localStorage: { getItem: (k) => (k === 'hes1217_store' ? JSON.stringify({ store_id: '1217', gas_token: TOK }) : null) },
      window: { open: () => ventana }, location: { href: 'tablero' },
      sb: { rpc: async (n, a) => { llamadas.push({ n, a }); return { data: { ok: true, codigo: COD } }; } },
      initSB: () => true,
    };
    vm.createContext(caja);
    vm.runInContext(mapa[0] + '\n' + fn[0] + '\n;globalThis.__p = abrirConTraspaso(' + JSON.stringify(URL_VENTAS) + ', TRASPASO_RPC["ventas"]);', caja);
    await caja.__p;
    t('pide el código de VENTAS (ventas_traspaso_crear) con la llave de su sesión', llamadas[0] && llamadas[0].n === 'ventas_traspaso_crear' && llamadas[0].a.p_token === TOK);
    t('abre Ventas con #c=código y sin la llave', ventana.location.href === URL_VENTAS + '#c=' + COD && !ventana.location.href.includes(TOK));
    t('el clic del Arqueo sigue pidiendo traspaso_crear', vm.runInContext('TRASPASO_RPC["1"]', caja) === 'traspaso_crear');
  }
  if (mal) { console.log('menú ventas: ' + mal + ' fallo(s)'); process.exit(1); }
  console.log('menú ventas: gerente, subgerente y fieldmaster por puesto; abre con SU código de un solo uso, nunca con la llave');
})();
