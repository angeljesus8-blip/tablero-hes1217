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

if (mal) { console.log('menú arqueo: ' + mal + ' falla(s)'); process.exit(1); }
console.log('menú arqueo: la tarjeta solo la ve gerencia, abre aparte y con su icono (8 casos)');
