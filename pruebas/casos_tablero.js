/* ============================================================
   Qué se comprueba del tablero, en castellano
   ============================================================
   Este archivo NO se ejecuta solo: lo corre `humo_tablero.js` dentro del
   mismo contexto que el JavaScript del tablero, que es la única forma de
   ver sus funciones sin tocar el archivo de producción.

   Cada comprobación es una invariante que, rota, significa que alguien en
   la tienda ve un número falso o un botón que no debería existir.
   Al añadir una, deja escrito POR QUÉ importa.
   ============================================================ */

aplicarTodo(Object.assign(_deSupabase(JSON.parse(JSON.stringify(TIENDA))), { __sb:true }));
const app = document.getElementById('app');

// ── 1 · Las seis pantallas se pintan ────────────────────────
for(const f of ['inicio','promo','apartados','eol','resurtir','inv']){
  let err = null;
  try { filtroActivo = f; busqueda = ''; render(); } catch(e){ err = e.message; }
  ok('la sección "'+f+'" se pinta', !err && app.innerHTML.length > 40, err || 'salió vacía');
}

// ── 2 · Y el buscador, incluso sin resultados ───────────────
for(const q of ['prueba','900003','cliente','zzzz']){
  let err = null;
  try { filtroActivo = 'promo'; busqueda = q; render(); } catch(e){ err = e.message; }
  ok('buscar "'+q+'" no revienta', !err, err);
}
busqueda = '';

// ── 3 · Los cinco estados de existencia ─────────────────────
/* 900008 y 900009 son la regla del 17-sep-2026: con la bodega en cero, una
   venta se come la pieza de piso SOLO si el artículo es EOL. En lo demás esa
   venta es un equipo traído de otra tienda o llegado del CEDIS, y el aparador
   se queda como está.

   Quien la aplica de verdad es `inventario_vivo`, que manda `exh_vendida` ya
   resuelto; esto es la SEGUNDA barrera, la del tablero, y cada fila prueba la
   suya. Comprobado con cebos:
     · 900008 (EOL, el servidor dice que la de piso ya se fue) — si el tablero
       dejara de restar `exh_vendida`, esta fila dice "50" y se cae. Ofrecer al
       50% una pieza vendida manda al asesor a buscar lo que no está.
     · 900009 (ACTIVO con más ventas que On Hand) — se queda en "piso" aunque
       el servidor mandara excedente, porque el tablero solo resta en los EOL.
       Es la barrera que sobrevive a un SQL viejo sin pegar.

   900010 es la pausa comercial (19-sep-2026): un EOL detenido tiene pieza de
   piso pero NO se remata. Antes la pausa era una lista dentro de tablero.html
   y solo escondía la tarjeta de la sección EOL: `estadoSku` seguía diciendo
   "50" en el buscador y Captura de Series cobraba a mitad de precio. Ahora la
   pausa es un campo de `eol_lista` y esta fila la fija: tiene que decir
   "piso" —hay pieza, no se vende— y no "50" ni "traer". */
const esperado = { '900001':'hay', '900002':'hay', '900003':'piso',
                   '900004':'50', '900005':'no', '900006':'traer', '900007':'traer',
                   '900008':'no', '900009':'piso', '900010':'piso' };
for(const sku of Object.keys(esperado)){
  const k = estadoSku(sku).k;
  ok('SKU '+sku+' es "'+esperado[sku]+'"', k === esperado[sku], 'dice "'+k+'"');
}

/* Un EOL en pausa sigue siendo EOL: no puede caer en Resurtir, porque ahí el
   mensaje es "pedir caja" y de un descontinuado no va a llegar ninguna. */
ok('el EOL en pausa no se ofrece ni se pide',
   !EOL.some(e => e.sku === '900010') &&
   !RESURTIR.some(x => x.sku === '900010') &&
   !AGOTADOS.some(x => x.sku === '900010') &&
   !tieneExistencia_('900010'));

/* Solo se vende lo que hay en bodega, o la de piso si está descontinuada.
   La exhibición de un producto ACTIVO no se vende — ver MAPA, cadena 5. */
ok('vendible = stock, o piso solo si es EOL',
   tieneExistencia_('900001') && tieneExistencia_('900004') &&
   !tieneExistencia_('900003') && !tieneExistencia_('900006'));

// ── 4 · El botón de apartar, solo donde toca ────────────────
filtroActivo = 'promo'; render();
const conBoton = [...new Set([...app.innerHTML.matchAll(/abrirApartado\('(\d+)'/g)].map(m => m[1]))];
// Desde el 24-nov-2026 un activo CON piezas sí se aparta (faltan unidades y se
// traen de otra tienda). El EOL con existencia sigue fuera.
ok('no se aparta un descontinuado con existencia',
   !conBoton.some(s => eolSkuSet.has(s) && tieneExistencia_(s) && !APARTAR_EXCEPCION.has(s)),
   conBoton.filter(s => eolSkuSet.has(s) && tieneExistencia_(s)).join(', '));
ok('no se aparta un descontinuado agotado',
   !conBoton.some(s => estadoSku(s).k === 'no'),
   conBoton.filter(s => estadoSku(s).k === 'no').join(', '));

// ── 5 · Los contadores no se contradicen ────────────────────
ok('Resurtir = sin nada + con pieza de piso',
   cuenta('resurtir') === AGOTADOS.length + RESURTIR.length,
   cuenta('resurtir') + ' vs ' + (AGOTADOS.length + RESURTIR.length));

/* Lo que jamás ha llegado NO se pide (18-dic-2026, decisión del gerente; antes
   era al revés). Ni la promo sin fila de inventario ni lo que solo está en el
   catálogo de referencia, que se reconoce por no traer precio. */
ok('la promo que nunca ha llegado no sale en Resurtir pero sí en Promos',
   ![...AGOTADOS, ...RESURTIR].some(x => x.sku === '900099') && PROMOS.some(x => x.sku === '900099'));
{
  const antes = D.inventario.slice(), _comp = compartirTexto;
  D.inventario.push({ sku:'900097', producto:'PRUEBA SOLO REFERENCIA', precio:0,   _onhand:0, _vendido:0, _exhibeRaw:0, _ev:0 },
                    { sku:'900098', producto:'PRUEBA RELOJ 41MM AGOTADO',     precio:999, _onhand:0, _vendido:0, _exhibeRaw:0, _ev:0 },
                    { sku:'900096', producto:'PRUEBA RELOJ 46MM CON PISO',      precio:999, _onhand:0, _vendido:0, _exhibeRaw:1, _ev:0 });
  calcDerivados();
  ok('lo que solo es referencia no sale en Resurtir', ![...AGOTADOS, ...RESURTIR].some(x => x.sku === '900097'));
  ok('lo que ya llegó y se acabó sí sale', AGOTADOS.some(x => x.sku === '900098'));
  let msj = '';
  compartirTexto = t => { msj = t; };
  resurtirWA();
  const reng = msj.split('\n');
  ok('el mensaje de Resurtir trae un renglón por producto y nada más',
     reng.length === AGOTADOS.length + RESURTIR.length && reng.every(r => /^• .+ \(SKU \d+\)$/.test(r)), msj);
  ok('el mensaje trae el agotado y el que conserva piso',
     reng.includes('• PRUEBA RELOJ 41MM AGOTADO (SKU 900098)') && reng.includes('• PRUEBA RELOJ 46MM CON PISO (SKU 900096)'), msj);
  ok('el mensaje va en una sola lista por nombre',
     reng.indexOf('• PRUEBA RELOJ 41MM AGOTADO (SKU 900098)') < reng.indexOf('• PRUEBA RELOJ 46MM CON PISO (SKU 900096)') &&
     reng.join() === listaResurtir_().map(x => '• ' + x.producto + ' (SKU ' + x.sku + ')').join());
  const _f = filtroActivo, _b = busqueda;
  filtroActivo = 'resurtir'; busqueda = ''; render();
  ok('Resurtir no se divide por pieza de piso',
     !/pedir caja|pedir urgente/.test(app.innerHTML) && app.innerHTML.includes('900098') && app.innerHTML.includes('900096'));
  filtroActivo = _f; busqueda = _b;
  compartirTexto = _comp;
  D.inventario = antes;
  calcDerivados();
}

/* El total del Assurant y la suma de las filas del equipo salen de la misma
   fuente desde v151. Si se separan, el gerente ve dos números distintos del
   mismo KPI y no sabe cuál reportar. */
const att = attTotal();
ok('Assurant: el total es la suma de las filas',
   filasLeaderboard().reduce((a, f) => a + f.total, 0) === att.c + att.s,
   filasLeaderboard().reduce((a, f) => a + f.total, 0) + ' vs ' + (att.c + att.s));

// Lo que cuenta la tarjeta de Apartados es trabajo pendiente, no historial
ok('Apartados cuenta solo los que faltan por entregar', cuenta('apartados') === 2,
   'dice ' + cuenta('apartados') + ', deberían ser 2 (ni el entregado ni el cancelado)');

// ── 6 · La sección y la búsqueda viajan en la URL ───────────
irA('resurtir');
ok('irA escribe la sección en la URL', location.hash === '#resurtir', location.hash);
busqueda = 'mate 11'; _urlAlDia();
ok('la búsqueda también va en la URL', /resurtir/.test(location.hash) && /mate/.test(location.hash),
   location.hash);

/* ── 7 · Resurtir es de gerente y subgerente (9-ago-2026) ────
   Pedirle mercancía al CD es trabajo de quien lleva la tienda. Lo que NO puede
   pasar es que al asesor se le esconda el producto: con el cliente enfrente
   necesita saber que existe y que se trae de otra tienda. Por eso aquí se
   comprueban las dos mitades, y la segunda es la que de verdad importa. */

// Los puestos, uno por uno. Salen de la lista cerrada de Admin → Equipo.
ok('el gerente y el subgerente gestionan',
   esPuestoDeGestion_('Gerente de Tienda') && esPuestoDeGestion_('Subgerente de Tienda'));
ok('el asesor no', !esPuestoDeGestion_('Asesor de Tienda'));
ok('el encargado y el auxiliar tampoco',
   !esPuestoDeGestion_('Encargado de Tienda') && !esPuestoDeGestion_('Auxiliar de Tienda'));
// Sonar escribe el mismo puesto de otra forma: "SUBGERENTE TIENDA RS"
ok('el puesto como lo escribe Sonar también cuenta', esPuestoDeGestion_('SUBGERENTE TIENDA RS'));
// Un acento de más al teclearlo a mano no debe costarle el acceso a nadie
ok('un acento mal puesto no lo tumba', esPuestoDeGestion_('Gérente de Tienda'));
ok('sin puesto no se adivina nada',
   !esPuestoDeGestion_('') && !esPuestoDeGestion_(null) && !esPuestoDeGestion_(undefined));

const _eraGestion = PUEDE_GESTIONAR;
PUEDE_GESTIONAR = false;                      // a partir de aquí, un asesor

busqueda = ''; filtroActivo = 'inicio'; render();
ok('al asesor no le sale la tarjeta de Resurtir en Inicio',
   app.innerHTML.indexOf("irA('resurtir')") < 0);

/* Entrar por la URL tampoco: el hash se teclea, se comparte y lo restaura
   continuidad.js al volver de WhatsApp. */
filtroActivo = 'resurtir'; render();
ok('al asesor un #resurtir lo deja en Inicio', filtroActivo === 'inicio', filtroActivo);
ok('y la URL no se queda apuntando a una sección que no verá',
   location.hash.indexOf('resurtir') < 0, location.hash);

/* El botón ✕ EOL marca un producto como descontinuado para toda la tienda:
   no es una acción de asesor ni aunque llegara a ver la fila. */
const _fila = RESURTIR[0] || AGOTADOS[0];
ok('el asesor no ve el botón ✕ EOL', rowResurtir(_fila).indexOf('marcarNoResurtir') < 0);

/* LA MITAD QUE IMPORTA: el buscador. El producto tiene que seguir saliendo,
   solo que bajo el encabezado del asesor —"se traen de otra tienda"— y no bajo
   la lista de pedidos del gerente. Si esto se rompe, el asesor le dice a un
   cliente "no lo tenemos" de un producto que sí se puede conseguir. */
filtroActivo = 'inicio'; busqueda = '900003'; render();
const _vistaAsesor = app.innerHTML;
ok('el asesor no ve el bloque "Hay que resurtir"',
   _vistaAsesor.indexOf('Hay que resurtir') < 0);
ok('pero el producto sigue apareciendo', _vistaAsesor.indexOf('900003') >= 0);
ok('y sale como algo que se puede conseguir',
   _vistaAsesor.indexOf('Se traen de otra tienda') >= 0);
/* Y no acaba en el cajón de los descontinuados. `mostrados` se arma con los
   SKU de los bloques pintados: si el de Resurtir era el único que lo reclamaba,
   al quitarlo el producto caería en "Ya no se maneja en la tienda" — o sea,
   pasaría de "se consigue" a "no lo pidas", que es peor que ocultarlo. */
ok('y no cae en "ya no se maneja en la tienda"',
   _vistaAsesor.indexOf('Ya no se maneja') < 0);

PUEDE_GESTIONAR = _eraGestion;                // vuelve el gerente
busqueda = ''; filtroActivo = 'inicio'; render();
ok('el gerente sí ve la tarjeta de Resurtir',
   app.innerHTML.indexOf("irA('resurtir')") >= 0);
ok('y el gerente sí ve el botón ✕ EOL',
   rowResurtir(_fila).indexOf('marcarNoResurtir') >= 0);


/* ── 8 · El Assurant del día solo se acepta de Supabase (17-ago-2026) ────

   El `modo=todo` del Apps Script trae su propio `ventas_hoy`, sacado de la
   hoja. Mientras la doble escritura viva, los dos dicen lo mismo; en cuanto se
   apague, la hoja se queda congelada y esa mitad de la respuesta seguiría
   llegando —además ~7 s DESPUÉS, o sea pisando la buena.

   Y no daría ningún error: daría un porcentaje. Un attach del 40 % de anteayer
   se ve exactamente igual de creíble que el de hoy, y es el número que se
   reporta con meta del 25 %.

   Se comprueban las DOS mitades a propósito. La segunda es la guardia; la
   primera es que la guardia no se haya pasado de frenada y deje el leaderboard
   vacío para siempre, que sería cambiar un fallo callado por otro. */
aplicarTodo(Object.assign(_deSupabase(JSON.parse(JSON.stringify(TIENDA))), { __sb:true }));
const _attSb = JSON.stringify(VENTAS_NUBE);
ok('las ventas de Supabase sí se aplican',
   !!(VENTAS_NUBE && VENTAS_NUBE['Prueba Uno'] && VENTAS_NUBE['Prueba Uno'].c === 2),
   'llegó ' + _attSb);
ok('y la carga queda marcada como buena', CARGAS.ventas === 'ok', 'quedó ' + CARGAS.ventas);

/* La guardia, rota a propósito: la misma forma que devuelve el GAS, con otro
   número y sin la marca `__sb`. Antes del 17-ago esto entraba sin más. */
aplicarTodo({ ventas_hoy: { vend: { 'Prueba Uno': { c:99, s:0 } } } });
ok('las ventas del Apps Script NO pisan las de Supabase',
   JSON.stringify(VENTAS_NUBE) === _attSb,
   'las pisó: ' + JSON.stringify(VENTAS_NUBE));
ok('y la carga se marca fallida, para que el banner lo diga',
   CARGAS.ventas === 'error', 'quedó ' + CARGAS.ventas);
ok('y el banner la nombra de forma reconocible en piso',
   CARGA_NOMBRE.ventas.indexOf('Assurant') >= 0);

// Se deja el tablero con los datos buenos, por si mañana alguien añade un caso 9.
aplicarTodo(Object.assign(_deSupabase(JSON.parse(JSON.stringify(TIENDA))), { __sb:true }));


/* ── 8-bis · El monto vendido en seguros (24-nov-2026) ───────────────────
   900099 está en promo (regular 5999, promo 4999): el seguro va por el regular.
   Lo que no tiene años se dice; nunca se cuenta como $0 ni como 1 año. */
{
  const T = JSON.parse(JSON.stringify(TIENDA));
  T.ventas_hoy = [
    { vendedor:'Prueba Uno', con_seguro:2, sin_seguro:0,
      seguros:[{ sku:'900099', anios:1 }, { sku:'900099', anios:null }] },
    { vendedor:'Prueba Dos', con_seguro:1, sin_seguro:0, seguros:[{ sku:'900099', anios:2 }] } ];
  aplicarTodo(Object.assign(_deSupabase(T), { __sb:true }));
  const r = seguroPara(5999);
  ok('el seguro de una promo va por el precio regular', montoSeguro('900099', 1) === r.p1, montoSeguro('900099', 1));
  const t = sumaSegurosTienda();
  ok('el monto suma 1 y 2 años', t && t.monto === r.p1 + r.p2, JSON.stringify(t));
  ok('y lo que no tiene años se cuenta aparte', t && t.sin === 1, JSON.stringify(t));
  busqueda = ''; filtroActivo = 'inicio'; render();
  ok('la tarjeta enseña el monto', app.innerHTML.indexOf(money(r.p1 + r.p2) + ' · 1 sin monto</b> en seguros') >= 0);
  const eraAb = EQUIPO_ABIERTO; EQUIPO_ABIERTO = true;
  ok('y cada asesor el suyo', equipoHtml().indexOf(money(r.p2) + '</span>') >= 0, equipoHtml());
  EQUIPO_ABIERTO = eraAb;
  // Un servidor sin el SQL no manda `seguros`: no se enseña nada, ni $0.
  aplicarTodo(Object.assign(_deSupabase(JSON.parse(JSON.stringify(TIENDA))), { __sb:true }));
  render();
  ok('sin el dato no inventa un monto', app.innerHTML.indexOf('en seguros') < 0);
}


/* ── 8-ter · La venta del día en productos, sin IVA (1-dic-2026) ─────────
   El servidor manda la suma CON IVA (precio de etiqueta) por asesor; el
   tablero la junta y la divide entre 1.16. Lo que no tiene precio se dice. */
{
  const T = JSON.parse(JSON.stringify(TIENDA));
  T.ventas_hoy = [
    { vendedor:'Prueba Uno', con_seguro:1, sin_seguro:1, seguros:[], venta:11600, sin_precio:1 },
    { vendedor:'Prueba Dos', con_seguro:0, sin_seguro:1, seguros:[], venta:5800,  sin_precio:0 } ];
  aplicarTodo(Object.assign(_deSupabase(T), { __sb:true }));
  const v = ventaTienda();
  ok('la venta suma a todos y quita el IVA', v && v.monto === 15000, JSON.stringify(v));
  ok('y lo que no tiene precio se cuenta aparte', v && v.sin === 1, JSON.stringify(v));
  busqueda = ''; filtroActivo = 'inicio'; render();
  ok('la tarjeta enseña la venta sin IVA',
     app.innerHTML.indexOf(money(15000) + ' · 1 sin precio</b> en productos') >= 0);
  // Un servidor sin supabase_venta_dia.sql no manda `venta`: ni $0.
  aplicarTodo(Object.assign(_deSupabase(JSON.parse(JSON.stringify(TIENDA))), { __sb:true }));
  render();
  ok('sin el dato no inventa una venta', app.innerHTML.indexOf('en productos') < 0);
}


/* ── 9 · La pieza de exhibición vendida desaparece del aparador ──────────
   Con los números REALES del caso que lo destapó (17-ago-2026, v175):
   HUAWEI WATCH FIT 4 — 5 piezas cerradas, 1 en exhibición, y esa se vendió
   marcada como pieza de piso.

   El servidor mandaba `exh_vendida = 1` y el tablero seguía pintando «1 en
   exhibición», porque aquí se volvía a restar el excedente sobre el almacén
   —`ev - onhand`— que desde v174 el servidor YA trae descontado. Con 5 en
   bodega, `max(0, 1-5)` es 0 y la resta se anulaba entera.

   Lo que estaba en juego no es el texto: `estadoSku` decide con `exhibe` si
   ofrece la última pieza al 50 %. Un aparador que no baja manda al asesor a
   buscar una caja que ya se llevó otro cliente. */
{
  const T = JSON.parse(JSON.stringify(TIENDA));
  // 900004 es el EOL con pieza de piso: el mismo caso del WATCH FIT 4. Tiene que
  // ser EOL, porque solo esos venden su exhibición (cadena 5 del MAPA).
  const fila = (T.inventario || []).find(function(x){ return x.sku === '900004'; });
  fila.onhand = 5; fila.vendido = 0; fila.exhibicion = 1; fila.exh_vendida = 1;
  aplicarTodo(Object.assign(_deSupabase(T), { __sb:true }));

  const inv = invBySku[fila.sku] || {};
  ok('las piezas cerradas no se tocan al vender la de exhibición',
     inv.stock === 5, 'stock ' + inv.stock);
  ok('y el aparador queda en cero, no en uno',
     inv.exhibe === 0, 'exhibe ' + inv.exhibe);

  /* La otra mitad: sin ventas de exhibición, el aparador sigue contando. Si
     alguien "arreglara" esto restando de más, el tablero escondería piezas de
     piso que sí están y nadie las ofrecería nunca. */
  fila.exh_vendida = 0;
  aplicarTodo(Object.assign(_deSupabase(T), { __sb:true }));
  ok('y sin ventas de exhibición el aparador sigue contando su pieza',
     (invBySku[fila.sku] || {}).exhibe === 1,
     'exhibe ' + (invBySku[fila.sku] || {}).exhibe);
}

// Y se deja otra vez con los datos buenos.
aplicarTodo(Object.assign(_deSupabase(JSON.parse(JSON.stringify(TIENDA))), { __sb:true }));


/* ── 10 · Un apartado dice CUÁNDO se cobró, no solo cuándo se entregó ────
   17-ago-2026. La tarjeta enseñaba «Entregado el …» y nada más. Falta la otra
   fecha, y es la que explica todo lo demás: el cliente pagó semanas antes, así
   que su ticket está en el corte de ESE día —a veces de otro mes— y por eso la
   entrega no cuenta para el Assurant ni descuenta stock.

   Con las dos fechas juntas, la distancia entre ellas se lee de un vistazo. */
{
  const T = JSON.parse(JSON.stringify(TIENDA));
  const ap = (T.apartados || []).find(function(a){ return a.estatus === 'Entregado'; });
  ap.creado_en    = '2026-07-20T10:00:00Z';   // cobrado en julio
  ap.entregado_en = '2026-08-17T17:00:00Z';   // entregado en agosto
  aplicarTodo(Object.assign(_deSupabase(T), { __sb:true }));

  const tarjeta = cardApartado(APARTADOS.find(function(a){ return a.estatus === 'Entregado'; }));
  ok('la tarjeta dice cuándo se cobró', tarjeta.indexOf('Cobrado el 20 jul') >= 0, tarjeta.slice(0,300));
  ok('y sigue diciendo cuándo se entregó', tarjeta.indexOf('Entregado el 17 ago') >= 0);

  /* La fecha se parte del texto, NO con `new Date(...)`: la cadena viene sin
     zona horaria y el navegador la tomaría como UTC. En México eso adelanta el
     día, así que un apartado cobrado a las 8 pm saldría con la fecha siguiente
     — el mismo error que ya obligó a calcular todas las fechas en hora de
     México dentro de la base. */
  ok('y una hora de la noche no se va al día siguiente',
     fechaCortaAp_('2026-07-20 20:30') === '20 jul',
     fechaCortaAp_('2026-07-20 20:30'));
}

aplicarTodo(Object.assign(_deSupabase(JSON.parse(JSON.stringify(TIENDA))), { __sb:true }));


/* ── 11 · La cotización suma lo que el asesor eligió (6-sep-2026) ────────
   Pedido en piso: sumar varios artículos con o sin garantía para decirle el
   total al cliente. No cobra nada — sustituye a la calculadora del celular,
   donde lo que se pierde es un seguro que no se sumó.

   ⚠️ Lo que se prueba es de dónde sale el número. El seguro elegido se lee del
   CHIP ACTIVO del bloque de precio, no de una copia propia: si se guardara
   aparte, tocar «1 año» y que la copia no se enterara sumaría sin garantía sin
   que nada lo dijera. Se comprueba montando los chips a mano y moviendo el
   activo, que es lo que hace `selSeg` en el teléfono. */
{
  COT = [];

  /* El bloque de precio tal como lo deja `segSelector`: tres chips, el primero
     activo. `crearEntorno` no está aquí —esta prueba corre sobre el DOM falso
     de humo_tablero—, así que se arma el mínimo que `cotSeguroElegido` mira. */
  function bloqueChips(id, activo){
    const chips = [0,1,2].map(function(i){
      return { classList: { contains: function(c){ return c === 'active' && i === activo; } } };
    });
    document.__nodos = document.__nodos || {};
    document.__nodos[id] = { querySelectorAll: function(){ return chips; } };
  }
  const getIdOrig = document.getElementById;
  document.getElementById = function(id){
    if(document.__nodos && document.__nodos[id]) return document.__nodos[id];
    return getIdOrig.call(document, id);
  };

  // Un reloj de $3,499 con «1 año» (+$1,549) y un teléfono de $24,999 sin seguro.
  bloqueChips('sg_1', 1);
  cotAgregar('100295900', encodeURIComponent('WATCH FIT 5'), 3499, 5048, 5178, 1549, 1679, 'sg_1');
  bloqueChips('sg_2', 0);
  cotAgregar('100269146', encodeURIComponent('PURA 80 PRO'), 24999, 28468, 29618, 3469, 4619, 'sg_2');

  ok('se suman los dos artículos', COT.length === 2, String(COT.length));
  ok('el reloj entra CON su garantía', COT[0].total === 5048, String(COT[0].total));
  ok('y guarda cuánto costó esa garantía', COT[0].seguro === 1549, String(COT[0].seguro));
  ok('el teléfono entra sin seguro', COT[1].total === 24999 && COT[1].seguro === 0,
     COT[1].total + '/' + COT[1].seguro);
  /* El total es la suma de los totales de cada línea, no el precio base más los
     seguros por otro lado: así, quitar una línea se lleva su seguro con ella. */
  ok('el total es lo que se le dice al cliente', cotTotal() === 30047, String(cotTotal()));

  /* «+1 año» PROTEGE DOS: el contratado se suma a la garantía de fábrica, y así
     es como hay que decírselo al cliente. Si esto se dijera «1 año» a secas, el
     asesor estaría vendiendo de menos lo mismo que cobra. */
  ok('un año contratado se cuenta como dos de protección',
     cotTextoSeguro(COT[0]).indexOf('protege 2') >= 0, cotTextoSeguro(COT[0]));
  ok('y sin seguro no dice nada de garantías', cotTextoSeguro(COT[1]) === '',
     cotTextoSeguro(COT[1]));

  // Quitar una línea se lleva su seguro: es lo mismo que devolver el artículo.
  cotQuitar(0);
  ok('quitar el reloj se lleva también su garantía', cotTotal() === 24999, String(cotTotal()));
  ok('y queda un solo artículo', COT.length === 1, String(COT.length));

  /* Sin precio no hay botón. Un «＋ Sumar» sobre un producto sin precio
     registrado metería un cero en la cuenta del cliente. */
  ok('sin precio no se ofrece sumar', botonCot('999', 'X', 0, 0, 0, 0, 0, 'sg_9') === '');
  ok('con precio sí', botonCot('999', 'X', 1000, 0, 0, 0, 0, 'sg_9').indexOf('cotAgregar') >= 0);

  /* ── El 50% también se suma (6-sep-2026) ────────────────────────────
     Visto en piso al día siguiente de publicar: «los artículos que están al 50%
     de descuento no los puedo sumar». El botón vivía dentro de `segSelector` y
     las tarjetas de EOL no lo usan — no tienen chips de garantía porque al 50%
     el equipo NO es elegible para Assurant.

     Y es justo el producto que más se cotiza junto a otro: el cliente que se
     lleva la pieza de aparador pregunta qué más le sale a cuenta. */
  {
    const eolListo = { estado:'listo', sku:'100259554', producto:'WATCH FIT 4 AL NG',
                       precio:3499, precio50:1750, exhibe:1, stock:0 };
    const htmlEol = cardEol(eolListo);
    ok('la tarjeta del 50% ofrece sumar', htmlEol.indexOf('cotAgregar') >= 0,
       htmlEol.slice(0, 260));
    /* Con SU precio, el rebajado. Sumar el de lista en una pieza al 50% le
       cobraría al cliente el doble de lo que se le está ofreciendo. */
    ok('y con el precio rebajado, no el de lista',
       htmlEol.indexOf('1750') >= 0 && htmlEol.indexOf(',3499,') < 0, 'no lleva el 50%');
    /* Sin garantía: la propia tarjeta avisa de que al 50% no es elegible. Los
       importes de seguro van en cero para que no dependa de que el bloque de
       chips no exista. */
    /* Los importes de seguro van en CERO. Los precios «con seguro» salen iguales
       al base —`botonCot` cae en `p1||p0`— y da igual: sin chips nunca se elige
       otra cosa que el 0. Lo que no puede pasar es que aparezca un importe de
       garantía en un producto que no la admite. */
    ok('sin importes de seguro', /1750,1750,1750,0,0/.test(htmlEol),
       (htmlEol.match(/cotAgregar\([^)]*\)/) || [''])[0]);
    /* Y el renglón dice QUÉ pieza es: en la cuenta que se le lee al cliente, el
       mismo modelo nuevo y el de aparador son dos líneas iguales con distinto
       importe. */
    ok('el nombre dice que es la pieza de exhibición',
       htmlEol.indexOf('exhibici') >= 0, 'no lo dice');

    // Una pendiente de agotar stock todavía NO se vende al 50%: no hay qué sumar.
    const htmlPend = cardEol({ estado:'pendiente', sku:'900009', producto:'X', stock:3, exhibe:1 });
    ok('un EOL que aún no llega al 50% no ofrece sumar',
       htmlPend.indexOf('cotAgregar') < 0);
  }

  document.getElementById = getIdOrig;
  COT = [];
}

/* ── 12 · Los MSI de la cotización salen del TOTAL (10-sep-2026) ─────────
   Pedido en piso: «en la cotización no aparecen los msi».

   ⚠️ Aquí es donde más valen, y por eso esconderlos costaba ventas: los plazos
   se alcanzan por importe, y el importe de la cuenta entera es mayor que el de
   cualquier artículo suelto. Un reloj de $5,048 llega a 6 MSI; con un teléfono
   al lado la cuenta pasa de $20,000 y alcanza 18. El asesor tenía el argumento
   delante y la pantalla no se lo decía.

   ⚠️ Los umbrales viven en `msiPlazos` y NADA MÁS AHÍ. Estaban copiados en dos
   sitios —el badge de la tarjeta y el WhatsApp del producto— y esto habría sido
   el tercero. Con tres copias, mover el mínimo de 6 MSI se hace en dos y el que
   falta no da error: solo deja de ofrecer meses que el cliente sí tiene. */
{
  COT = [];

  /* ── Los umbrales, una sola vez ─────────────────────────────────────── */
  ok('menos de $1,500 no alcanza ningún plazo', msiPlazos(1499).length === 0,
     JSON.stringify(msiPlazos(1499)));
  ok('desde $1,500 hay 6 MSI', JSON.stringify(msiPlazos(1500)) === '[6]',
     JSON.stringify(msiPlazos(1500)));
  ok('desde $10,000 hay 6 y 12', JSON.stringify(msiPlazos(10000)) === '[6,12]',
     JSON.stringify(msiPlazos(10000)));
  ok('desde $20,000 hay 6, 12 y 18', JSON.stringify(msiPlazos(20000)) === '[6,12,18]',
     JSON.stringify(msiPlazos(20000)));

  /* ── El badge de la tarjeta no cambió al unificar ────────────────────
     `msiInfo` se reescribió sobre `msiPlazos`, así que lo que hay que probar
     es que sigue enseñando lo mismo: los DOS plazos más largos, el mayor
     primero, y el banco solo en los 18 —que es la única condición que
     restringe—. */
  const b6 = msiInfo(5048), b12 = msiInfo(12000), b18 = msiInfo(30047);
  ok('con $5,048 el badge ofrece solo 6 MSI',
     b6.indexOf('6 MSI') >= 0 && b6.indexOf('12 MSI') < 0, b6);
  ok('con $12,000 ofrece 12 y 6, el mayor primero',
     b12.indexOf('12 MSI') >= 0 && b12.indexOf('6 MSI') >= 0
       && b12.indexOf('12 MSI') < b12.indexOf('6 MSI'), b12);
  ok('con $30,047 ofrece 18 y 12, y NO baja a 6',
     b18.indexOf('18 MSI') >= 0 && b18.indexOf('12 MSI') >= 0
       && b18.indexOf('>6 MSI') < 0, b18);
  ok('el banco se nombra solo en los 18',
     b18.indexOf(MSI_18_BANCOS) >= 0 && b12.indexOf(MSI_18_BANCOS) < 0,
     b12 + ' || ' + b18);
  ok('sin importe no hay badge', msiInfo(0) === '', msiInfo(0));

  /* ── El panel: el plazo sale de la suma, no de cada artículo ─────────── */
  COT = [
    { sku:'100295900', producto:'WATCH FIT 5',  total:5048,  seguro:1549, anios:1 },
    { sku:'100269146', producto:'PURA 80 PRO', total:24999, seguro:0,    anios:0 }
  ];
  cotPintar();
  const panel = document.getElementById('cotMsi').innerHTML;
  ok('el panel dice 18 MSI aunque ningún artículo llegue solo',
     panel.indexOf('18 MSI') >= 0, panel);
  ok('y el reloj por su cuenta no llegaría', msiPlazos(5048).indexOf(18) < 0);

  /* ⚠️ Se repinta al quitar, no solo al abrir. Quitar el teléfono baja la
     cuenta a $5,048: unos 18 MSI que se quedaran de la cuenta anterior serían
     meses ofrecidos al cliente que ya no tiene. */
  cotQuitar(1);
  const tras = document.getElementById('cotMsi').innerHTML;
  ok('al quitar un artículo los MSI bajan con el total',
     tras.indexOf('18 MSI') < 0 && tras.indexOf('6 MSI') >= 0, tras);

  // Y vaciándola no queda ningún plazo colgado.
  cotQuitar(0);
  ok('la cotización vacía no ofrece plazos',
     document.getElementById('cotMsi').innerHTML === '',
     document.getElementById('cotMsi').innerHTML);

  /* ── El mensaje que se le manda al cliente ───────────────────────────── */
  COT = [
    { sku:'100295900', producto:'WATCH FIT 5',  total:5048,  seguro:1549, anios:1 },
    { sku:'100269146', producto:'PURA 80 PRO', total:24999, seguro:0,    anios:0 }
  ];
  let enviado = '';
  const openOrig = window.open;
  window.open = function(url){ enviado = decodeURIComponent(String(url)); };
  cotCompartir();
  window.open = openOrig;
  ok('el mensaje lleva los plazos', enviado.indexOf('MSI') >= 0, enviado.slice(0, 160));
  ok('los lleva TODOS, que en un mensaje sí caben',
     enviado.indexOf('6 MSI') >= 0 && enviado.indexOf('12 MSI') >= 0
       && enviado.indexOf('18 MSI') >= 0, enviado.slice(-160));
  /* El asterisco sin su nota es una restricción que el cliente no puede leer. */
  ok('y si hay 18, dice de qué bancos',
     enviado.indexOf(MSI_18_BANCOS) >= 0, enviado.slice(-160));
  ok('el total sigue siendo el de la cuenta',
     enviado.indexOf(money(30047)) >= 0, enviado.slice(-160));

  COT = [];
}

/* ============================================================
   PREVENTA  (17-sep-2026)
   ============================================================
   El 5-sep un cliente no pudo apartar un PURA 90S PRO MAX NJ: la base contestó
   «Cupo agotado: 6 de 6» con los 6 equipos entregados desde hacía semanas. El
   SKU se bloqueó por haberse vendido bien, y no había pantalla para destrabarlo.

   Lo que se comprueba aquí es lo que, roto, no da ningún error: una tarjeta que
   no se puede pintar porque el equipo aún no existe en el inventario, y la
   diferencia entre «sin límite» y «cupo agotado», que se ven parecido y mandan
   lo contrario.
   ============================================================ */
{
  const guardada = PREVENTA;
  PREVENTA = [
    // El caso del 5-sep: no está en el inventario ni en el catálogo de prueba.
    { sku:'900201', producto:'PRUEBA PREVENTA SIN CUPO', precio:22999,
      cupo:6, quedan:0, apartadas:6 },
    // Preventa abierta sin tope: el corporativo aún no reparte piezas.
    { sku:'900202', producto:'PRUEBA PREVENTA SIN LIMITE', precio:18999,
      cupo:null, quedan:null, apartadas:3 },
    // Ya llegó el embarque (900001 tiene stock) y la preventa sigue abierta.
    { sku:'900001', producto:'PRUEBA PREVENTA CON STOCK', precio:9999,
      cupo:10, quedan:7, apartadas:3 }
  ];

  filtroActivo = 'preventa'; busqueda = ''; render();
  const h = app.innerHTML;

  /* La razón de ser de la preventa: el equipo NO está en inventario, así que si
     la tarjeta dependiera del catálogo no habría nada que enseñar. */
  ok('la preventa pinta un equipo que no está en el inventario',
     h.indexOf('PRUEBA PREVENTA SIN CUPO') >= 0 && !invBySku['900201'],
     'no salió la tarjeta del SKU que no existe todavía');

  const conBotonPv = [...new Set([...h.matchAll(/abrirApartado\('(\d+)'/g)].map(m => m[1]))];

  /* Cupo agotado = no se aparta. Dejarlo apartar manda al asesor a llenar un
     formulario que la base va a rechazar, con el cliente delante. */
  ok('el cupo agotado no ofrece apartar', conBotonPv.indexOf('900201') < 0,
     '900201 tiene botón con quedan 0');

  /* Y al revés: "sin límite" NO es "agotado". Es el mismo hueco en la pantalla
     y significan lo contrario; pintarlos igual bloquea una preventa que estaba
     abierta de par en par. */
  ok('sin límite sí deja apartar', conBotonPv.indexOf('900202') >= 0,
     '900202 (cupo null) se quedó sin botón');
  /* Se busca la pastilla —`>SIN CUPO<`— y no el texto suelto: el nombre del
     producto de prueba también lleva esas palabras, y contar apariciones a secas
     daría una prueba que pasa o falla según cómo se llame el equipo. */
  ok('y no se anuncia como agotado',
     h.split('>SIN CUPO<').length === 2,
     'la pastilla "SIN CUPO" sale ' + (h.split('>SIN CUPO<').length - 1) +
     ' vez/veces: el de cupo null también se dio por agotado');

  /* Si el gerente la reabre con existencia (la base la cierra sola al llegar,
     ver supabase_preventa_autocierre.sql), se sigue pudiendo apartar. Esta es la diferencia con `botonApartar`, que solo ofrece
     apartar lo que NO se puede vender hoy. */
  ok('con existencia se sigue pudiendo apartar en preventa',
     conBotonPv.indexOf('900001') >= 0 && estadoSku('900001').k === 'hay');

  // El buscador tiene que encontrarlo por nombre: no está en ninguna otra lista.
  busqueda = 'preventa sin cupo'; render();   // el buscador guarda lo tecleado en minúsculas
  ok('el buscador encuentra lo que está en preventa',
     app.innerHTML.indexOf('PRUEBA PREVENTA SIN CUPO') >= 0);
  busqueda = '';

  ok('con preventa, el Inicio la ofrece', seccionTieneItems('preventa'));

  /* El seguro se cotiza sobre el precio REGULAR (17-oct-2026). Desde la v248
     la tarjeta lo calculaba sobre el de preventa: el Watch D3 a $7,999 (regular
     $9,999) decía «Con Seguro 1 año: $9,608» y en caja eran $9,678. */
  {
    const promosG = PROMOS;
    PROMOS = promosG.concat([{ sku:'900208', producto:'PRUEBA PREVENTA CON CEA', pr:9999, pp:7999,
                               d1:'2026-01-01', d2:'2099-12-31' }]);
    const conCea = cardPreventa({ sku:'900208', producto:'PRUEBA PREVENTA CON CEA', precio:7999,
                                  cupo:null, quedan:null, apartadas:0 });
    const bien = money(7999 + seguroPara(9999, '900208').p1);
    const mal  = money(7999 + seguroPara(7999, '900208').p1);
    ok('el seguro de la preventa se cotiza sobre el regular', conCea.indexOf(bien) >= 0, conCea);
    ok('y no sobre el precio de preventa', bien === mal || conCea.indexOf(mal) < 0, mal);

    const sinReg = cardPreventa({ sku:'900209', producto:'PRUEBA PREVENTA SIN REGULAR', precio:7999,
                                  cupo:null, quedan:null, apartadas:0 });
    ok('sin regular conocido no inventa un total con seguro', sinReg.indexOf('Con Seguro') < 0, sinReg);
    ok('y dice qué falta', /falta el precio regular/.test(sinReg), sinReg);
    PROMOS = promosG;
  }

  /* Y el resto del año no existe: sin preventa abierta, ni tarjeta en Inicio ni
     sección a la que entrar. Vacío es el estado normal. */
  PREVENTA = [];
  ok('sin preventa, la sección desaparece',
     !seccionTieneItems('preventa') && !seccionVisible_('preventa'));
  filtroActivo = 'inicio'; render();
  ok('y el Inicio no la nombra', app.innerHTML.indexOf('🎁 Preventa') < 0);

  PREVENTA = guardada;
  filtroActivo = 'inicio'; busqueda = ''; render();
}


/* ── 14 · El concurso Oro/Plata, al lado del Assurant (21-sep-2026) ──────
   ============================================================
   El marcador vivía solo dentro de Captura de Series, que es donde se sube el
   ticket. Ángel lo pidió también en el tablero, junto al Assurant: es la
   pantalla que el equipo abre sin ir a buscar nada.

   Lo que se comprueba aquí es lo que, roto, NO da ningún error:

     · un marcador congelado después de que el concurso termine — nadie lo
       leería como terminado, lo leería como el marcador de hoy;
     · un «🥇 0 🥈 0» para quien no ha llevado ningún ticket, que pinta como
       resultado y es la ausencia de uno;
     · «quedan 0 días» el último día, cuando todavía se puede subir un ticket.
   ============================================================ */
{
  const guardado = CONCURSO;

  CONCURSO = { hasta:'2026-10-15', dias:24, filas:[
    { vendedor:'ANA QUIROGA',   oro:3, plata:5, tickets:9 },
    { vendedor:'LUIS BERMUDEZ', oro:0, plata:0, tickets:0 }
  ]};
  filtroActivo = 'inicio'; busqueda = ''; render();
  let h = app.innerHTML;

  ok('con concurso vigente, el Inicio lo enseña', h.indexOf('Concurso Oro y Plata') >= 0);
  ok('y va junto al Assurant, no en otra pestaña',
     h.indexOf('Assurant del día') >= 0 &&
     h.indexOf('Assurant del día') < h.indexOf('Concurso Oro y Plata'));
  ok('con los oros y platas de cada quien',
     h.indexOf('🥇 3') >= 0 && h.indexOf('🥈 5') >= 0);
  ok('el total de la tienda se suma solo', h.indexOf('3 oros · 5 platas') >= 0);
  ok('y se dice cuánto queda', h.indexOf('quedan 24 días') >= 0);

  /* Quien no ha llevado ninguno sale en un guion. Un cero con medalla se lee
     como que compitió y perdió. */
  ok('quien no lleva tickets sale con guion, no con ceros',
     h.indexOf('🥇 0') < 0 && h.indexOf('🥈 0') < 0);

  /* El último día todavía cuenta: se puede subir el ticket de hoy. */
  CONCURSO = Object.assign({}, CONCURSO, { dias:0 }); render();
  ok('el último día se dice como último día',
     app.innerHTML.indexOf('ÚLTIMO DÍA') >= 0 && app.innerHTML.indexOf('quedan 0') < 0);

  /* Y con el periodo abierto pero sin un solo ticket, se dice dónde se suben —
     una tarjeta vacía no explica qué hacer. */
  CONCURSO = { hasta:'2026-10-15', dias:5, filas:[] }; render();
  h = app.innerHTML;
  ok('sin tickets, la tarjeta dice dónde se suben',
     h.indexOf('Aún no hay tickets') >= 0 && h.indexOf('Captura de Series') >= 0);
  ok('y no inventa un total de tienda', h.indexOf('0 oros') < 0);

  /* LO QUE DE VERDAD PROTEGE ESTE BLOQUE: que el concurso terminado deje de
     enseñarse. La decisión es de `concursoVigente` + `concursoArmar`, que
     están aparte de la llamada justo para poder probarlas sin red. */
  const abierto  = [{ id:1, desde:'2026-09-15', hasta:'2026-10-15', vigente:true,  dias_restantes:24 }];
  const cerrado  = [{ id:1, desde:'2026-08-01', hasta:'2026-08-31', vigente:false, dias_restantes:-21 }];
  const marcador = [{ empno:'900001', vendedor:'ANA QUIROGA', oro:'3', plata:'5', ninguno:'1', tickets:'9' }];

  ok('un periodo vigente se reconoce', !!concursoVigente(abierto));
  ok('y uno terminado NO', concursoVigente(cerrado) === null);
  ok('sin periodo en la base tampoco hay concurso',
     concursoVigente([]) === null && concursoVigente(null) === null);

  /* El caso de la PWA abierta el 16 de octubre: la base dice que el periodo
     cerró y el marcador tiene que irse, no quedarse congelado. */
  ok('terminado el concurso, el marcador se retira',
     concursoArmar(concursoVigente(cerrado), marcador) === null);

  /* Y un corte de red NO es el fin del concurso: se deja lo que hubiera. */
  ok('sin respuesta del marcador no se borra lo que ya estaba',
     concursoArmar(concursoVigente(abierto), null) === undefined);

  /* Los números llegan como texto desde PostgREST; si no se convierten, el
     total de la tienda saldría concatenado ("35" en vez de 8). */
  const armado = concursoArmar(concursoVigente(abierto), marcador);
  ok('los conteos llegan como número, no como texto',
     armado.filas[0].oro === 3 && armado.filas[0].plata === 5);

  CONCURSO = null; render();
  ok('sin concurso, la tarjeta desaparece entera',
     app.innerHTML.indexOf('Concurso Oro y Plata') < 0 &&
     app.innerHTML.indexOf('cn-card') < 0);
  ok('y el Assurant sigue en su sitio', app.innerHTML.indexOf('Assurant del día') >= 0);

  CONCURSO = guardado;
  filtroActivo = 'inicio'; busqueda = ''; render();
}

/* ── 15 · «1 año» sale marcado de entrada (22-sep-2026) ──────────────────
   Decisión de Ángel para subir el Assurant attach: la tarjeta abre cotizando
   con un año de seguro. Lo que se protege aquí es lo que falla callando:

   · que el número grande, los meses y el «Sumar» digan LO MISMO que el chip
     marcado. `cotSeguroElegido` lee el chip activo; si el precio de arriba
     fuera sin seguro y el chip dijera «1 año», se sumaría una cosa y se
     cantaría otra.
   · que el precio con seguro diga que lo incluye — si no, el asesor lo canta
     como precio del equipo — y en años de protección (1 contratado = 2).
   · que el tachado y el −% de la promo NO acompañen a un precio con seguro:
     $3,998 junto a un $3,999 tachado insinúa una rebaja que no existe.
   · y la única excepción: lo que no tiene rango de seguro abre en «Sin
     seguro». El M-Pencil NO lo es (Ángel, 22-sep: «va con seguro»; la regla de
     no ponerle seguro es de los combos) — se prueba para que nadie la reponga
     creyendo que falta. */
{
  const chipsDe = h => (h.match(/class="seg-chip( active)?"/g) || []);
  const activo  = h => chipsDe(h).findIndex(c => / active"/.test(c));

  // Un producto de $2,999 en promo, regular $3,999. El seguro va por el precio
  // REGULAR (así lo cobra Assurant): se pregunta a la misma tabla del tablero.
  const seg = seguroPara(3999, '900001').p1;
  const h = segSelector('900001', 3999, 2999, '', 3999, 25, 'PRUEBA TEL');
  ok('el chip marcado de entrada es «1 año»', activo(h) === 1, 'activo=' + activo(h));
  ok('el precio grande ya trae el seguro', h.indexOf('>' + money(2999 + seg) + '<') >= 0, h.slice(0, 300));
  ok('y dice que lo incluye, en años de protección',
     h.indexOf('con seguro · protege 2 años') >= 0);
  ok('los meses salen del precio con seguro', h.indexOf(money(Math.ceil((2999 + seg) / 6))) >= 0);
  ok('el tachado de la promo nace oculto', /class="precio-reg" style="display:none"/.test(h));
  ok('y el −% también', /class="ah" style="display:none"/.test(h));

  const lapiz = segSelector('900050', 1999, 1999, '', null, 0, 'm-pencil de prueba');
  ok('el M-Pencil vendido solo abre con «1 año», como todo', activo(lapiz) === 1, 'activo=' + activo(lapiz));
  ok('y con sus tres chips', chipsDe(lapiz).length === 3);

  const barato = segSelector('900051', 99, 99, '', null, 0, 'CABLE');
  ok('sin rango de seguro abre en «Sin seguro»', activo(barato) === 0 && chipsDe(barato).length === 1,
     chipsDe(barato).length + ' chips, activo=' + activo(barato));

  // El render entero: toda tarjeta con precio sale con UN solo chip marcado.
  filtroActivo = 'promo'; busqueda = ''; render();
  const bloques = app.innerHTML.split('class="seg-sel"').slice(1);
  ok('cada tarjeta de precio tiene exactamente un chip marcado',
     bloques.length > 0 && bloques.every(b => (b.split('class="seg-chips"')[1] || '')
       .split('</div>')[0].split(' active"').length === 2), bloques.length + ' bloques');
  filtroActivo = 'inicio'; render();
}

/* ── 16 · El nombre en lenguaje de cliente, conectado (22-sep-2026) ──────
   Las reglas las prueba nombres_cliente.js. Aquí, que el tablero las USE en
   los tres sitios que importan —lo que se pinta, lo que se busca y lo que se
   le manda al cliente— sin perder la descripción del sistema, que es la que
   trae la etiqueta de la caja. */
{
  const D1 = 'AUDIF IN EAR HW F-BUDS PRO 4 VD';
  const h = nomProd(D1);
  ok('la tarjeta dice el modelo para el cliente', h.indexOf('>Audífonos Huawei FreeBuds Pro 4<') >= 0, h);
  ok('el color va abajo, traducido', h.indexOf('>Verde<') >= 0, h);
  ok('y la descripción del sistema sigue ahí, para empatar la caja', h.indexOf('>' + D1 + '<') >= 0, h);
  ok('al cliente le llega el nombre que entiende', nomLinea(D1) === 'Audífonos Huawei FreeBuds Pro 4 · Verde', nomLinea(D1));

  // El buscador: por las dos formas y sin acentos.
  const bOrig = busqueda;
  for(const q of ['audifonos', 'audífonos', 'freebuds', 'f-buds', 'verde', '900001']){
    busqueda = q;
    ok('buscar «' + q + '» lo encuentra', coincide(D1, '900001'));
  }
  busqueda = 'freeclip'; ok('y no encuentra otro producto', !coincide(D1, '900001'));
  busqueda = bOrig;

  // Sin nombres.js (no llegó el <script>): se pinta lo crudo, no se rompe.
  const guard = global.nombreCliente; delete global.nombreCliente; _nomMemo.clear();
  let crudo = '', err = null;
  try { crudo = nomProd(D1); } catch(e){ err = e.message; }
  ok('sin nombres.js la tarjeta no revienta', !err, err);
  ok('y pinta la descripción tal cual', crudo.indexOf('>' + D1 + '<') >= 0, crudo);
  global.nombreCliente = guard; _nomMemo.clear();

  // Las tarjetas de verdad lo usan.
  filtroActivo = 'promo'; busqueda = ''; render();
  ok('las tarjetas de precio pintan el nombre con nomProd', app.innerHTML.indexOf('class="nom-modelo"') >= 0);
  filtroActivo = 'inicio'; render();
}

/* ── 17 · Apartados: sin perder el primer toque al dar Entregar (v378) ───
   Al abrir el tablero o volver tras 5 min, las cargas de la nube repintaban
   `#app.innerHTML` incluso cuando nada cambió o justo mientras el asesor tocaba
   «✅ Entregar», borrando el botón antes del `click`. Además, asignar/entregar
   mandaban de vuelta a `#preventa` en vez de `#apartados`. */
{
  const apOrig = APARTADOS.slice();
  const hrefOrig = location.href;
  filtroActivo = 'apartados'; busqueda = ''; render();

  // Contar escrituras reales a `app.innerHTML`
  let escrituras = 0;
  let _val = app.innerHTML;
  Object.defineProperty(app, 'innerHTML', {
    configurable: true,
    get(){ return _val; },
    set(v){ escrituras++; _val = v; }
  });

  // 1. Mismo contenido desde la nube: no toca el DOM ni borra los botones.
  renderDesdeNube();
  ok('refresco sin cambios en Apartados no reemplaza app.innerHTML', escrituras === 0, 'escrituras=' + escrituras);
  aplicarTodo(Object.assign(_deSupabase(JSON.parse(JSON.stringify(TIENDA))), { __sb:true }));
  ok('aplicarTodo sin cambios en Apartados no reemplaza app.innerHTML', escrituras === 0, 'escrituras=' + escrituras);

  // 2. Si SÍ cambia un apartado pero el dedo está tocando, el repintado espera.
  APARTADOS = apOrig.concat([Object.assign({}, apOrig[1], { id:'99', cliente:'Cliente Cinco' })]);
  _marcarInicioToque();
  const pintoAhora = renderDesdeNube();
  ok('con toque en curso, renderDesdeNube pospone el repintado',
     pintoAhora === false && escrituras === 0 && _renderNubePend === true,
     'pinto=' + pintoAhora + ' escrituras=' + escrituras);

  // Al soltar el dedo sigue la ventana corta (350 ms) para que corra `click`.
  _marcarFinToque();
  _soltarRenderNube();
  ok('recién soltado el dedo, sigue esperando para dejar correr click',
     escrituras === 0 && _renderNubePend === true, 'escrituras=' + escrituras);

  // Terminada la ventana de toque, aplica el repintado pendiente una sola vez.
  _toqueHasta = Date.now() - 1;
  _soltarRenderNube();
  ok('al vencer la ventana del toque, aplica el repintado pendiente',
     escrituras === 1 && _renderNubePend === false && app.innerHTML.indexOf('Cliente Cinco') >= 0,
     'escrituras=' + escrituras);

  // Restaurar propiedad simple de `app.innerHTML`
  delete app.innerHTML;
  app.innerHTML = _val;

  // 3. `asignarSerie` y `entregarApartado` regresan a `#apartados` (no `#preventa`),
  //    avisan «Abriendo…» y bloquean toques repetidos mientras navega (v383).
  APARTADOS = apOrig;
  _apSoltarNav();
  const btnAsg = { disabled: false, textContent: '🔁 Cambiar serie' };
  asignarSerie('2', btnAsg);
  ok('asignarSerie regresa a tablero.html#apartados',
     String(location.href || '').indexOf('volver=tablero.html%23apartados') >= 0, location.href);
  ok('asignarSerie deshabilita el botón y muestra Abriendo…',
     btnAsg.disabled === true && btnAsg.textContent === 'Abriendo…',
     JSON.stringify(btnAsg));
  // Un segundo toque mientras navega NO reinicia location.href
  entregarApartado('2');
  ok('segundo toque mientras navega no cancela ni cambia la URL en curso',
     String(location.href || '').indexOf('accion=asignar') >= 0, location.href);
  ok('renderDesdeNube no repinta encima mientras navega',
     renderDesdeNube() === false);

  // Al volver (pageshow / _apSoltarNav), el botón se restaura y se puede navegar de nuevo.
  _apSoltarNav();
  ok('_apSoltarNav restaura el botón y libera el candado',
     btnAsg.disabled === false && btnAsg.textContent === '🔁 Cambiar serie' && _apNavegando === false,
     JSON.stringify(btnAsg));

  const btnEnt = { disabled: false, textContent: '✅ Entregar' };
  entregarApartado('2', btnEnt);
  ok('entregarApartado regresa a tablero.html#apartados',
     String(location.href || '').indexOf('accion=entregar&volver=tablero.html%23apartados') >= 0, location.href);
  ok('entregarApartado deshabilita el botón y muestra Abriendo…',
     btnEnt.disabled === true && btnEnt.textContent === 'Abriendo…',
     JSON.stringify(btnEnt));
  _apSoltarNav();

  // 4. Preventa y Concurso no repintan Apartados si no corresponden a la sección.
  ok('cargarConcursoNube solo repinta en Inicio sin búsqueda',
     /filtroActivo\s*===\s*'inicio'\s*&&\s*!busqueda/.test(cargarConcursoNube.toString()));
  ok('cargarPreventaNube no repinta Apartados',
     /filtroActivo\s*===\s*'inicio'\s*\|\|\s*filtroActivo\s*===\s*'preventa'/.test(cargarPreventaNube.toString()));

  location.href = hrefOrig;
  filtroActivo = 'inicio'; busqueda = ''; render();
}


