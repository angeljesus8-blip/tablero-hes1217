/* ============================================================
   Acumulado del mes de tienda en Menú principal (index.html)
   ============================================================
   28-dic-2026. Corre en cada commit desde `verificar.py`.

   Comprueba que la tarjeta «Acumulado del mes» en `index.html`:
     1. pide `tablero_mes_resumen` enviando `p_token` (nunca abierta)
     2. pinta Solo producto, Total acumulado, Attach tienda (% + piezas +
        dinero en seguros) y Tickets del mes divididos en Oro y Plata
     3. si la nube contesta vacío o no autorizado, no inventa ceros
     4. conserva caché local prefijada `hes1217_mes_tienda`
     5. ya no se duplica en `tablero.html`
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

const raiz = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');
const tableroHtml = fs.readFileSync(path.join(raiz, 'tablero.html'), 'utf8');

const bloques = html.match(/<script[^>]*>[\s\S]*?<\/script>/g) || [];
const js = bloques
  .filter(b => !/\ssrc=/.test(b.slice(0, b.indexOf('>'))))
  .filter(b => !/type="module"/.test(b.slice(0, b.indexOf('>'))))
  .map(b => b.slice(b.indexOf('>') + 1, b.lastIndexOf('</script>')))
  .join('\n;\n');

const fallos = [];
function ok(titulo, cond, det){
  if(!cond) fallos.push(titulo + (det ? ' -> ' + det : ''));
}

// 0. No duplicado en tablero.html
ok('tablero.html ya no pinta Acumulado del mes (vive solo en index.html)',
   tableroHtml.indexOf('tablero_mes_resumen') < 0 && tableroHtml.indexOf('mesTiendaHtml') < 0);

// Montar DOM mínimo para index.html
const els = {};
function mkEl(id){
  if(!els[id]) els[id] = { id, style:{}, dataset:{}, value:'', textContent:'', innerHTML:'',
    className:'', classList:{ add(){}, remove(){}, toggle(){}, contains(){ return false; } },
    querySelectorAll:()=>[], addEventListener(){}, setAttribute(){}, getAttribute:()=>'' };
  return els[id];
}
const store = {};
let respMes = { ok: true, vacio: true };
const llamadas = [];

const sandbox = {
  console, Math, Number, String, JSON, Array, Object, Date, RegExp, Promise,
  SB_URL: 'https://prueba.supabase.co', SB_KEY: 'key-prueba',
  setTimeout: () => 0, clearTimeout: () => {},
  AbortController: class { constructor(){ this.signal = {}; } abort(){} },
  location: { replace(){}, href:'' },
  navigator: {},
  document: {
    getElementById: mkEl,
    querySelectorAll: () => [],
    addEventListener: () => {}
  },
  localStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  },
  fetch: (url, opts) => {
    const u = String(url || '');
    let body = {};
    try{ body = JSON.parse((opts && opts.body) || '{}'); }catch(e){}
    if(u.indexOf('/rpc/tablero_mes_resumen') >= 0){
      llamadas.push(body);
      return Promise.resolve({ ok:true, status:200, json:() => Promise.resolve(respMes) });
    }
    return Promise.resolve({ ok:true, status:200, json:() => Promise.resolve([]) });
  }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

// Extraer solo las funciones de Acumulado del mes de index.html y ejecutarlas
const trozo = js.match(/\/\* ── Acumulado del mes[\s\S]*?\/\* ── Fin acumulado del mes ── \*\//);
if(!trozo){
  console.log('menú · acumulado del mes: no encontré el bloque de Acumulado del mes en index.html');
  process.exit(1);
}
vm.runInContext(trozo[0] + '\n;globalThis.__api = { cargar: cargarMesMenu_, pintar: pintarMesMenu_ };',
                sandbox, { filename:'index-mes.js' });

const api = sandbox.__api;
const cfg = { store_id:'1217', nombre:'Prueba', gas_token:'tok-prueba-123' };

(async function(){
  // 1. Respuesta completa con ventas, attach+dinero y Oro/Plata (cifras ficticias)
  {
    respMes = {
      ok: true, vacio: false,
      venta_productos: 912345.40,
      venta_total: 1085432.10,
      gar_pzas: 28, gar_elegible: 80, gar_monto: 94500.50, attach_pct: 35.0,
      tickets_oro: 2, tickets_plata: 7,
      periodo: 'sep 2026 (al 15/09 · Ventas Semanales)'
    };
    await api.cargar(cfg);
    ok('llama tablero_mes_resumen con p_token',
       llamadas.length === 1 && llamadas[0].p_token === 'tok-prueba-123' && llamadas[0].p_store === '1217',
       JSON.stringify(llamadas));
    const h = mkEl('mesResumen').innerHTML;
    ok('pinta título Acumulado del mes', h.indexOf('Acumulado del mes') >= 0, h);
    ok('pinta corte corto con sin IVA', h.indexOf('al 15/09') >= 0 && h.indexOf('sin IVA') >= 0, h);
    ok('pinta Solo producto ($912,345)', h.indexOf('Solo producto') >= 0 && h.indexOf('912,345') >= 0, h);
    ok('pinta Total acumulado ($1,085,432)', h.indexOf('Total acumulado') >= 0 && h.indexOf('1,085,432') >= 0, h);
    ok('pinta Attach tienda (35%)', h.indexOf('35%') >= 0, h);
    ok('pinta piezas vendidas de elegibles (28 de 80 elegibles)', h.indexOf('28 de 80 elegibles') >= 0, h);
    ok('pinta acumulado en dinero de seguros (94,500.50)', h.indexOf('94,500.50') >= 0, h);
    ok('pinta Oro (2) y Plata (7) separados',
       h.indexOf('Oro') >= 0 && h.indexOf('>2<') >= 0 && h.indexOf('Plata') >= 0 && h.indexOf('>7<') >= 0, h);
    ok('guarda caché en clave prefijada hes1217_mes_tienda', !!store['hes1217_mes_tienda']);
  }

  // 2. Respuesta vacía: limpia tarjeta y caché
  {
    respMes = { ok: true, vacio: true };
    await api.cargar(cfg);
    ok('con respuesta vacía no pinta tarjeta', mkEl('mesResumen').innerHTML === '');
    ok('con respuesta vacía limpia caché', !store['hes1217_mes_tienda']);
  }

  // 3. Respuesta no autorizada: no pinta nada
  {
    delete store['hes1217_mes_tienda'];
    mkEl('mesResumen').innerHTML = '';
    respMes = { ok: false, error: 'no_autorizado' };
    await api.cargar(cfg);
    ok('con no_autorizado no pinta tarjeta', mkEl('mesResumen').innerHTML === '');
  }

  // 4. Sin venta_productos ni medallero (null): igual pinta total y attach sin inventar ceros
  {
    delete store['hes1217_mes_tienda'];
    respMes = {
      ok: true, vacio: false,
      venta_productos: null,
      venta_total: 420000,
      gar_pzas: 12, gar_elegible: 60, gar_monto: 18250.25, attach_pct: 20.0,
      tickets_oro: null, tickets_plata: null,
      periodo: 'sep 2026'
    };
    await api.cargar(cfg);
    const h = mkEl('mesResumen').innerHTML;
    ok('sin venta_productos pinta Total acumulado (420,000)', h.indexOf('420,000') >= 0, h);
    ok('sin medallero no inventa Oro/Plata', h.indexOf('🥇 Oro') < 0 && h.indexOf('🥈 Plata') < 0, h);
  }

  if(fallos.length){
    console.log('menú · acumulado del mes: ' + fallos.length + ' fallo(s)');
    fallos.forEach(f => console.log('   · ' + f));
    process.exit(1);
  }
  console.log('menú · acumulado del mes: ventas (producto/total), attach con dinero y tickets Oro/Plata con candado');
})();
