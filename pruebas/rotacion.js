/* ============================================================
   Tarjeta y pantalla «Rotación» (gerente y subgerente, HES 1217)
   30-dic-2026 (v384 + v385)
   ============================================================
   Corre en cada commit desde `verificar.py`.

   Qué vigila:
     1 · Menú (`index.html`): solo gerencia (rol gerente o ficha con admin)
         ve la tarjeta «Rotación»; asesor y subgerente sin admin NO la ven;
         Admin sigue siendo la última tarjeta; icono existe y está en sw.js.
     2 · `rotacion.html` con gerencia por PIN: llama `rotacion_productos` con
         `p_store` y `p_token`, pinta los 3 estados de primera entrada,
         primera/última venta, resumen combinado y filtros/orden.
     3 · Semáforo y filtros v385: <25 d verde, 25–40 d dorado (bordes exactos
         24/25/40/41), +40 d naranja, 0 ventas rojo aparte, agotados fuera.
     4 · Promo vigente vs COSTO PROMEDIO (sin IVA): calcula margen real sobre
         precio promo/regular sin IVA (1.16), alerta «Bajo costo» si es negativo
         y muestra «Sin costo» si aún no se carga Sonar.
     5 · `admin.html`: `parseInforme` detecta `COSTO PROMEDIO` sin confundirlo
         con `TOTAL COSTO PROMEDIO` y `subirCatalogo` invoca `carga_costos`.
     6 · Gerente por correo (sin ficha): verifica con `admin_de` y firma con JWT.
     7 · Asesor: NO llama al servidor, limpia caché y muestra «Solo gerencia».
     8 · SQL pendiente (404) y escape XSS.
   Datos inventados: el repo es público.
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const raiz = path.join(__dirname, '..');
const htmlIndex = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');
const htmlRot = fs.readFileSync(path.join(raiz, 'rotacion.html'), 'utf8');
const htmlAdmin = fs.readFileSync(path.join(raiz, 'admin.html'), 'utf8');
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

// ── 2 · Pantalla rotacion.html (datos 100% inventados) ─────────────────────
const TOKEN = 'S' + 'a'.repeat(64);
const JWT = 'jwt-gerente-rotacion';
const STORE = {
  store_id: '1217', nombre: 'Tienda Demo', gas_token: TOKEN,
  vence: new Date(Date.now() + 3600000).toISOString()
};
const GER_PIN = { empno: '900001', nombre: 'Elena Navarro Gálvez', puesto: 'Subgerente de Tienda', admin: true };
const ASESOR  = { empno: '900004', nombre: 'Jorge Medina Rejón', puesto: 'Asesor de Ventas', admin: false };

const FILAS_DEMO = [
  // Naranja (+40 días = 61 d) con promo vigente y margen positivo (11600 / 1.16 = 10000 vs costo 7400 => 26.0%, +$2,600)
  {
    sku: '9001001', descripcion: 'TABLET DEMO 12" 8/256GB AZ +TCL', precio: 13999,
    precio_pro: 11600, promo_hasta: '2027-01-15', costo: 7400,
    vigente: true, es_eol: false, stock: 2, exhibicion: 1,
    primera_entrada_en: null, previo_a_rotacion: true,
    vendidas: 1, primera_venta: '2026-08-12', ultima_venta: '2026-08-12', dias_sin_venta: 61
  },
  // Dorado (límite superior exacto: 40 días) con promo BAJO COSTO (2320 / 1.16 = 2000 vs costo 2200 => -10.0%, -$200)
  {
    sku: '9001002', descripcion: 'TABLET DEMO 12" 8/256GB RS+PEN', precio: 3499,
    precio_pro: 2320, promo_hasta: '2027-01-10', costo: 2200,
    vigente: true, es_eol: false, stock: 2, exhibicion: 0,
    primera_entrada_en: null, previo_a_rotacion: true,
    vendidas: 1, primera_venta: '2026-09-25', ultima_venta: '2026-09-25', dias_sin_venta: 40
  },
  // Dorado (límite inferior exacto: 25 días), sin promo vigente, sin costo
  {
    sku: '9001003', descripcion: 'BOCINA DEMO NG', precio: 2999,
    precio_pro: null, promo_hasta: null, costo: null,
    vigente: true, es_eol: false, stock: 1, exhibicion: 0,
    primera_entrada_en: '2027-01-02T16:00:00Z', previo_a_rotacion: false,
    vendidas: 3, primera_venta: '2026-10-01', ultima_venta: '2026-12-05', dias_sin_venta: 25
  },
  // Verde (límite justo debajo de dorado: 24 días)
  {
    sku: '9001004', descripcion: 'CARGADOR DEMO BN', precio: 1160,
    precio_pro: null, promo_hasta: null, costo: 880,
    vigente: true, es_eol: false, stock: 5, exhibicion: 0,
    primera_entrada_en: null, previo_a_rotacion: true,
    vendidas: 10, primera_venta: '2026-07-01', ultima_venta: '2026-12-06', dias_sin_venta: 24
  },
  // Sin ventas (0 ventas con stock) + cebo XSS
  {
    sku: '9002001', descripcion: 'RELOJ DEMO 4 NG <img src=x onerror=alert(1)>', precio: 3499,
    precio_pro: null, promo_hasta: null, costo: 2100,
    vigente: true, es_eol: false, stock: 4, exhibicion: 1,
    primera_entrada_en: '2027-01-05T18:30:00Z', previo_a_rotacion: false,
    vendidas: 0, primera_venta: null, ultima_venta: null, dias_sin_venta: null
  },
  // Solo exhibición (0 bodega, 1 exhibición, 50 días -> NO debe pintarse naranja ni entrar a +40 d)
  {
    sku: '9004001', descripcion: 'BANDA DEMO 11 NG', precio: 1499,
    precio_pro: null, promo_hasta: null, costo: 900,
    vigente: false, es_eol: false, stock: 0, exhibicion: 1,
    primera_entrada_en: null, previo_a_rotacion: true,
    vendidas: 4, primera_venta: '2026-08-01', ultima_venta: '2026-11-10', dias_sin_venta: 50
  },
  // Solo exhibición con 0 ventas (0 bodega, 1 exhibición -> NO debe entrar a Sin ventas)
  {
    sku: '9004002', descripcion: 'BANDA DEMO 11 AZ', precio: 1499,
    precio_pro: null, promo_hasta: null, costo: 900,
    vigente: false, es_eol: false, stock: 0, exhibicion: 1,
    primera_entrada_en: null, previo_a_rotacion: true,
    vendidas: 0, primera_venta: null, ultima_venta: null, dias_sin_venta: null
  },
  // Agotado (45 días, pero stock=0 -> NO debe entrar en filtro naranja ni dorado)
  {
    sku: '9003001', descripcion: 'AUDIFONO DEMO 4 VD', precio: 4299,
    precio_pro: null, promo_hasta: null, costo: 2500,
    vigente: false, es_eol: true, stock: 0, exhibicion: 0,
    primera_entrada_en: null, previo_a_rotacion: false,
    vendidas: 6, primera_venta: '2026-07-10', ultima_venta: '2026-11-15', dias_sin_venta: 45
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

  // Contadores de los 5 chips (solo_exh cuenta en Con stock, NO en dorado/naranja/sin_venta)
  ok('contadores: stock=7, dorado(25-40)=2, naranja(+40)=1, sin_venta=1, todos=8',
    a.ent.el('cntStock').textContent === '7'
    && a.ent.el('cntDorado').textContent === '2'
    && a.ent.el('cntNaranja').textContent === '1'
    && a.ent.el('cntSinVenta').textContent === '1'
    && a.ent.el('cntTodos').textContent === '8');

  const listaA = a.ent.htmlDe('lista');
  ok('PIN gerencia: muestra los 7 con stock/exh y oculta el agotado en vista inicial',
    listaA.includes('9001001') && listaA.includes('9001002') && listaA.includes('9001003')
    && listaA.includes('9001004') && listaA.includes('9002001')
    && listaA.includes('9004001') && listaA.includes('9004002') && !listaA.includes('9003001'));
  ok('PIN gerencia: los con bodega van antes que los solo exhibición en orden rezago',
    listaA.indexOf('9001004') < listaA.indexOf('9004001')
    && listaA.indexOf('9001004') < listaA.indexOf('9004002'));
  ok('PIN gerencia: distingue fecha real vs Previo al registro',
    listaA.includes('5 ene 2027') && listaA.includes('Previo al registro'));
  ok('PIN gerencia: escapa HTML/XSS de descripciones',
    !listaA.includes('<img src=x') && listaA.includes('&lt;img src=x'));

  // Colores de tarjeta (dorado 25-40, naranja +40, sin-venta 0, verde <25, solo_exh neutro)
  const cardsPorSku = {};
  for (const r of a.ent.correr('ITEMS')) {
    cardsPorSku[r.sku] = a.ent.correr('renderCard(' + JSON.stringify(r) + ')');
  }
  ok('color naranja (+40 d = 61 d): lleva clase prod naranja y badge naranja',
    cardsPorSku['9001001'].includes('class="prod naranja"') && cardsPorSku['9001001'].includes('badge naranja'));
  ok('color dorado (límite 40 d): lleva clase prod dorado y badge dorado',
    cardsPorSku['9001002'].includes('class="prod dorado"') && cardsPorSku['9001002'].includes('badge dorado'));
  ok('color dorado (límite 25 d): lleva clase prod dorado',
    cardsPorSku['9001003'].includes('class="prod dorado"'));
  ok('color verde (límite 24 d): ni dorado ni naranja, lleva badge ok',
    !cardsPorSku['9001004'].includes('dorado') && !cardsPorSku['9001004'].includes('naranja')
    && cardsPorSku['9001004'].includes('badge ok'));
  ok('sin ventas (con bodega): lleva clase sin-venta y badge bad',
    cardsPorSku['9002001'].includes('class="prod sin-venta"') && cardsPorSku['9002001'].includes('badge bad'));
  ok('solo exhibición 50 d: tarjeta neutra y badge «Solo exhibición · 50 d»',
    cardsPorSku['9004001'].includes('class="prod"') && cardsPorSku['9004001'].includes('Solo exhibición · 50 d'));
  ok('solo exhibición 0 vtas: tarjeta neutra y badge «Solo exhibición · 0 vtas»',
    cardsPorSku['9004002'].includes('class="prod"') && cardsPorSku['9004002'].includes('Solo exhibición · 0 vtas'));

  // Promo actual vs Costo promedio (cálculo exacto con IVA 1.16)
  ok('promo + margen positivo (9001001): muestra Promo, 26.0%, +$2,600 y c/IVA $8,584',
    cardsPorSku['9001001'].includes('Promo actual')
    && cardsPorSku['9001001'].includes('26.0%')
    && cardsPorSku['9001001'].includes('+$2,600')
    && cardsPorSku['9001001'].includes('$8,584')
    && cardsPorSku['9001001'].includes('mg-ok'));
  ok('promo bajo costo (9001002): marca Bajo costo -10.0% (-$200) en rojo (mg-bad)',
    cardsPorSku['9001002'].includes('Bajo costo -10.0%')
    && cardsPorSku['9001002'].includes('-$200')
    && cardsPorSku['9001002'].includes('mg-bad'));
  ok('margen apretado <15% (9001004: 1000 vs 880 = 12.0%): marca en ámbar (mg-warn)',
    cardsPorSku['9001004'].includes('12.0%') && cardsPorSku['9001004'].includes('mg-warn'));
  ok('sin costo (9001003): muestra «Sin costo» y «Sin promo vigente»',
    cardsPorSku['9001003'].includes('Sin costo') && cardsPorSku['9001003'].includes('Sin promo vigente'));

  // Filtros exactos: dorado (25-40), naranja (+40) y sin_venta solo con bodega > 0
  const fDorado = a.ent.correr("filtrarYOrdenar(ITEMS, 'dorado', '', 'rezago')");
  const fNaranja = a.ent.correr("filtrarYOrdenar(ITEMS, 'naranja', '', 'rezago')");
  const fSinVenta = a.ent.correr("filtrarYOrdenar(ITEMS, 'sin_venta', '', 'rezago')");
  ok('filtro dorado: devuelve exactamente los 2 de 25–40 d (40d antes que 25d)',
    fDorado.length === 2 && fDorado[0].sku === '9001002' && fDorado[1].sku === '9001003');
  ok('filtro naranja: devuelve solo el de +40 d con bodega (excluye solo_exh 50 d y agotado 45 d)',
    fNaranja.length === 1 && fNaranja[0].sku === '9001001');
  ok('filtro sin_venta: devuelve solo el de 0 ventas con bodega (excluye solo_exh 0 vtas)',
    fSinVenta.length === 1 && fSinVenta[0].sku === '9002001');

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
  ok('filtro todos + orden mas_vendidos: incluye los 8 y pone el de 10 vendidas primero',
    todos.length === 8 && todos[0].sku === '9001004');
  ok('SKU agotado nuevo sin entrada muestra «Aún sin entrada» y etiqueta EOL',
    cardsPorSku['9003001'].includes('Aún sin entrada') && cardsPorSku['9003001'].includes('EOL'));

  // ── 3 · admin.html: lector de COSTO PROMEDIO sin confundir con TOTAL COSTO PROMEDIO ──
  ok('admin.html: busca columna COSTO excluyendo TOTAL',
    /includes\('COSTO'\)\s*&&\s*!x\.includes\('TOTAL'\)/.test(htmlAdmin));
  ok('admin.html: sube costos mediante sbCargaAdmin(carga_costos)',
    /sbCargaAdmin\('carga_costos'/.test(htmlAdmin));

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
    d.ent.htmlDe('avisoBox').includes('rotacion_costos_promo.sql'));

  if (mal) {
    console.log('rotación: ' + mal + ' falla(s)');
    process.exit(1);
  }
  console.log('rotación: menú solo gerencia, semáforo 25–40 d dorado / +40 d naranja, promo vs costo c/IVA, carga_costos en Admin y bloqueo a asesor OK');
})();
