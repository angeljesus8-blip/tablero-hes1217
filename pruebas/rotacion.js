/* ============================================================
   Tarjeta y pantalla «Rotación» (solo gerencia, HES 1217) — 30-dic-2026
   ============================================================
   Corre en cada commit desde `verificar.py`.

   Qué vigila:
     1 · Menú (`index.html`): solo gerencia (rol gerente o ficha con admin)
         ve la tarjeta «Rotación»; asesor y subgerente sin admin NO la ven;
         Admin sigue siendo la última tarjeta; icono existe y está en sw.js.
     2 · `rotacion.html` con gerencia por PIN: llama `rotacion_productos` con
         `p_store` y `p_token`, pinta los 3 estados de primera entrada
         (fecha real, «Previo al registro» y «Aún sin entrada»), primera/última
         venta, resumen combinado al buscar y filtros/orden.
     3 · `rotacion.html` con gerente por correo (sin ficha): verifica con
         `admin_de` y firma la RPC con `Bearer <JWT>`.
     4 · `rotacion.html` como asesor (sin admin y sin sesión de correo): NO
         llama al servidor, limpia caché previa y muestra «Solo gerencia».
     5 · Si el SQL aún no está pegado (404): avisa con claridad.
     6 · Descripciones raras (HTML/XSS) salen escapadas.
   Datos inventados: el repo es público.
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const raiz = path.join(__dirname, '..');
const htmlIndex = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');
const htmlRot = fs.readFileSync(path.join(raiz, 'rotacion.html'), 'utf8');
const swTxt = fs.readFileSync(path.join(raiz, 'sw.js'), 'utf8');
const { crearEntorno } = require('./dom.js');

let mal = 0;
const ok = (n, c, det) => {
  if (!c) { mal++; console.log('  MAL ', n + (det ? ' — ' + det : '')); }
};

// ── 1 · Tarjeta en el menú (CARDS + renderMenuCards reales de index.html) ──
const mCards = htmlIndex.match(/const CARDS = \[[\s\S]*?\n\];/);
const mRender = htmlIndex.match(/function renderMenuCards\([\s\S]*?\n\}/);
ok('index.html tiene CARDS y renderMenuCards', !!(mCards && mRender));

function pintaMenu(rol, ficha) {
  const salida = { innerHTML: '' };
  const caja = {
    console,
    document: { getElementById: (id) => (id === 'menuCards' ? salida : null) },
    localStorage: { getItem: (k) => (k === 'hes1217_empleado' && ficha ? JSON.stringify(ficha) : null) },
  };
  vm.createContext(caja);
  vm.runInContext(mCards[0] + '\n' + mRender[0] + '\n;renderMenuCards(' + JSON.stringify(rol) + ');', caja);
  return salida.innerHTML;
}

if (mCards && mRender) {
  const tieneRot = (h) => h.includes('href="rotacion.html"');
  const ultimaHref = (h) => {
    const hs = [...h.matchAll(/<a [^>]*href="([^"]+)"/g)].map(m => m[1]);
    return hs[hs.length - 1];
  };
  ok('menú: asesor NO ve Rotación', !tieneRot(pintaMenu('asesor', { empno: '900004', nombre: 'Jorge Medina Rejón', admin: false, puesto: 'Asesor' })));
  ok('menú: asesor sin ficha NO ve Rotación', !tieneRot(pintaMenu('asesor', null)));
  ok('menú: subgerente sin admin NO ve Rotación', !tieneRot(pintaMenu('asesor', { empno: '900003', nombre: 'María Fuentes Bravo', admin: false, puesto: 'Subgerente' })));
  const gHtml = pintaMenu('gerente', null);
  const subHtml = pintaMenu('asesor', { empno: '900002', nombre: 'Elena Navarro Gálvez', admin: true, puesto: 'Subgerente' });
  ok('menú: gerente (correo) SÍ ve Rotación', tieneRot(gHtml));
  ok('menú: subgerente con admin SÍ ve Rotación', tieneRot(subHtml));
  ok('menú: Admin sigue siendo la última tarjeta', ultimaHref(gHtml) === 'admin.html' && ultimaHref(subHtml) === 'admin.html');
  ok('menú: lleva icono 3D ./iconos/rotacion.png y respaldo ⏱️', gHtml.includes('./iconos/rotacion.png') && gHtml.includes('⏱️'));
  ok('repo: iconos/rotacion.png existe', fs.existsSync(path.join(raiz, 'iconos', 'rotacion.png')));
  ok('sw.js: precachea rotacion.html e iconos/rotacion.png',
    swTxt.includes("'./rotacion.html'") && swTxt.includes("'./iconos/rotacion.png'"));
}

// ── 2 · Pantalla rotacion.html ──────────────────────────────────────────────
const TOKEN = 'S' + 'a'.repeat(64);
const JWT = 'jwt-gerente-rotacion';
const STORE = {
  store_id: '1217', nombre: 'Tienda Demo', gas_token: TOKEN,
  vence: new Date(Date.now() + 3600000).toISOString()
};
const GER_PIN = { empno: '900001', nombre: 'Elena Navarro Gálvez', puesto: 'Subgerente de Tienda', admin: true };
const ASESOR  = { empno: '900004', nombre: 'Jorge Medina Rejón', puesto: 'Asesor de Ventas', admin: false };

const FILAS_DEMO = [
  {
    sku: '9001001', descripcion: 'TABLET DEMO 12" 8/256GB AZ +TCL', precio: 18500,
    vigente: true, es_eol: false, stock: 2, exhibicion: 1,
    primera_entrada_en: null, previo_a_rotacion: true,
    vendidas: 1, primera_venta: '2026-08-12', ultima_venta: '2026-08-12', dias_sin_venta: 90
  },
  {
    sku: '9001002', descripcion: 'TABLET DEMO 12" 8/256GB RS+PEN', precio: 16500,
    vigente: true, es_eol: false, stock: 2, exhibicion: 0,
    primera_entrada_en: null, previo_a_rotacion: true,
    vendidas: 1, primera_venta: '2026-09-25', ultima_venta: '2026-09-25', dias_sin_venta: 61
  },
  {
    sku: '9002001', descripcion: 'RELOJ DEMO 4 NG <img src=x onerror=alert(1)>', precio: 3499,
    vigente: true, es_eol: false, stock: 4, exhibicion: 1,
    primera_entrada_en: '2027-01-05T18:30:00Z', previo_a_rotacion: false,
    vendidas: 0, primera_venta: null, ultima_venta: null, dias_sin_venta: null
  },
  {
    sku: '9003001', descripcion: 'AUDIFONO DEMO 4 VD', precio: 4299,
    vigente: false, es_eol: true, stock: 0, exhibicion: 0,
    primera_entrada_en: null, previo_a_rotacion: false,
    vendidas: 6, primera_venta: '2026-07-10', ultima_venta: '2026-12-20', dias_sin_venta: 10
  }
];

const esperar = () => new Promise(r => setTimeout(r, 35));

function supaFalso(manda) {
  return {
    createClient: () => ({
      auth: { getSession: () => Promise.resolve({ data: { session: manda === 'sin_sesion' ? null : { access_token: JWT } } }) },
      rpc: (fn) => Promise.resolve({ data: fn === 'admin_de' ? (manda === true) : null })
    })
  };
}

const nombresMod = {};
vm.runInNewContext(fs.readFileSync(path.join(raiz, 'nombres.js'), 'utf8'), nombresMod);

function abrirRot(opts) {
  const llamadas = [];
  const fetchFalso = (url, opciones) => {
    const body = JSON.parse((opciones && opciones.body) || '{}');
    const auth = ((opciones && opciones.headers) || {}).Authorization || '';
    llamadas.push({ url, auth, body });
    if (opts.status === 404) {
      return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(opts.filas || FILAS_DEMO) });
  };
  const ls = Object.assign({ hes1217_store: JSON.stringify(opts.store || STORE) }, opts.lsExtra || {});
  if (opts.quien) ls.hes1217_empleado = JSON.stringify(opts.quien);
  const extras = Object.assign({ Intl, nombreCliente: nombresMod.nombreCliente }, opts.supa ? { supabase: opts.supa } : {});
  const ent = crearEntorno({ html: htmlRot, ruta: '/t/rotacion.html', fetch: fetchFalso, ls, extras });
  return { ent, llamadas };
}

(async () => {
  // Caso A: Gerencia con PIN diario
  const a = abrirRot({ quien: GER_PIN });
  await esperar();
  ok('PIN gerencia: arranca sin error', !a.ent.err, a.ent.err);
  ok('PIN gerencia: llama rotacion_productos con p_store y p_token',
    a.llamadas.length === 1
    && /\/rpc\/rotacion_productos$/.test(a.llamadas[0].url)
    && a.llamadas[0].body.p_store === '1217'
    && a.llamadas[0].body.p_token === TOKEN);
  const listaA = a.ent.htmlDe('lista');
  ok('PIN gerencia: muestra los 3 con stock en filtro inicial y oculta el agotado',
    listaA.includes('9001001') && listaA.includes('9001002') && listaA.includes('9002001') && !listaA.includes('9003001'));
  ok('PIN gerencia: distingue fecha real vs Previo al registro',
    listaA.includes('5 ene 2027') && listaA.includes('Previo al registro'));
  ok('PIN gerencia: escapa HTML/XSS de descripciones',
    !listaA.includes('<img src=x') && listaA.includes('&lt;img src=x'));
  ok('PIN gerencia: orden por defecto pone Sin ventas antes que 90d y 61d',
    listaA.indexOf('9002001') < listaA.indexOf('9001001') && listaA.indexOf('9001001') < listaA.indexOf('9001002'));

  // Búsqueda combinada ("tablet demo")
  const qEl = a.ent.el('q');
  qEl.value = 'tablet demo';
  a.ent.correr('pintar()');
  const listaBusq = a.ent.htmlDe('lista');
  const resBusq = a.ent.htmlDe('resumen');
  ok('búsqueda: encuentra las 2 Tablet Demo y excluye el Reloj',
    listaBusq.includes('9001001') && listaBusq.includes('9001002') && !listaBusq.includes('9002001'));
  ok('búsqueda: resumen combina 1ra venta (12 ago 2026) y última (25 sep 2026)',
    resBusq.includes('12 ago 2026') && resBusq.includes('25 sep 2026') && resBusq.includes('2 productos'));

  // Filtro "Todo el catálogo" muestra el agotado con "Aún sin entrada"
  qEl.value = '';
  const todos = a.ent.correr("filtrarYOrdenar(ITEMS, 'todos', '', 'mas_vendidos')");
  ok('filtro todos + orden mas_vendidos: pone el de 6 vendidas primero',
    todos.length === 4 && todos[0].sku === '9003001');
  const cardAgot = a.ent.correr("renderCard(filtrarYOrdenar(ITEMS, 'todos', '', 'mas_vendidos')[0])");
  ok('SKU nuevo sin entrada muestra «Aún sin entrada» y etiqueta EOL',
    cardAgot.includes('Aún sin entrada') && cardAgot.includes('EOL'));

  // Caso B: Gerente por correo (sin ficha)
  const b = abrirRot({
    quien: null,
    store: { store_id: '1217', nombre: 'Tienda Demo', gas_token: 'llave-tienda', vence: new Date(Date.now() + 3600000).toISOString() },
    supa: supaFalso(true)
  });
  await esperar();
  ok('gerente por correo: firma la RPC con Bearer JWT',
    b.llamadas.length === 1 && b.llamadas[0].auth === 'Bearer ' + JWT);
  ok('gerente por correo: pinta los productos',
    b.ent.htmlDe('lista').includes('9001001'));

  // Caso C: Asesor sin admin ni sesión de correo
  const c = abrirRot({
    quien: ASESOR,
    supa: supaFalso('sin_sesion'),
    lsExtra: { hes1217_rotacion: JSON.stringify({ ts: Date.now(), filas: FILAS_DEMO }) }
  });
  await esperar();
  ok('asesor: NO llama a rotacion_productos', c.llamadas.length === 0);
  ok('asesor: muestra bloqueo «Solo gerencia» y limpia caché previa',
    c.ent.htmlDe('bloqueoBox').includes('Solo gerencia')
    && !c.ent.LS.hes1217_rotacion);

  // Caso D: SQL aún no pegado (404)
  const d = abrirRot({ quien: GER_PIN, status: 404 });
  await esperar();
  ok('SQL pendiente (404): avisa qué archivo ejecutar',
    d.ent.htmlDe('avisoBox').includes('rotacion_productos.sql'));

  if (mal) {
    console.log('rotación: ' + mal + ' falla(s)');
    process.exit(1);
  }
  console.log('rotación: menú solo gerencia (arriba de Admin), PIN + correo JWT, bloqueo a asesor, 3 estados de 1ra entrada, búsqueda y escape XSS OK');
})();
