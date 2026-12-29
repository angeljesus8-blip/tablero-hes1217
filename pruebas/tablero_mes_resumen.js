/* ============================================================
   Acumulado del mes de tienda en Tablero (Attach + Oro/Plata)
   ============================================================
   28-dic-2026. Corre en cada commit desde `verificar.py`.

   Comprueba que la tarjeta «Acumulado del mes» en `tablero.html`:
     1. pide `tablero_mes_resumen` enviando `p_token` (nunca abierta)
     2. pinta el attach de tienda (porcentaje + piezas) y los tickets
        del mes divididos en Oro y Plata
     3. si la nube contesta vacío o no autorizado, no inventa ceros
     4. conserva caché local prefijada `hes1217_mes_tienda`
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { domFalso } = require('./entorno.js');

const raiz = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(raiz, 'tablero.html'), 'utf8');
const js = (html.match(/<script(?![^>]*\ssrc=)[^>]*>[\s\S]*?<\/script>/g) || [])
  .map(b => b.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '')).join('\n;\n');

const fallos = [];
function ok(titulo, cond, det){
  if(!cond) fallos.push(titulo + (det ? ' -> ' + det : ''));
}

domFalso();
global.localStorage.setItem('hes1217_store', JSON.stringify({
  store_id:'1217', nombre:'Prueba', gas_token:'tok-prueba-123'
}));
Object.assign(global, require('../nombres.js'));

let respMes = { ok: true, vacio: true };
const llamadas = [];
global.fetch = function(url, opts){
  const u = String(url || '');
  let body = {};
  try{ body = JSON.parse((opts && opts.body) || '{}'); }catch(e){}
  if(u.indexOf('/rpc/tablero_mes_resumen') >= 0){
    llamadas.push(body);
    return Promise.resolve({ ok:true, status:200, json:() => Promise.resolve(respMes) });
  }
  return Promise.resolve({ ok:true, status:200, json:() => Promise.resolve([]) });
};

vm.runInThisContext(js + `
  ;global.__mesApi = {
    cargar: cargarMesTiendaNube,
    html: mesTiendaHtml,
    reset: function(){ MES_TIENDA = null; localStorage.removeItem(MES_TIENDA_KEY); },
    lsGet: function(k){ return localStorage.getItem(k); }
  };
`, { filename:'tablero+mes.js' });

const api = global.__mesApi;
const content = () => global.document.getElementById('app').innerHTML;

(async function(){
  // 1. Respuesta válida con attach y Oro/Plata (cifras ficticias)
  {
    api.reset();
    llamadas.length = 0;
    respMes = {
      ok: true, vacio: false,
      gar_pzas: 28, gar_elegible: 80, attach_pct: 35.0,
      tickets_oro: 2, tickets_plata: 7,
      periodo: 'sep 2026 (al 15/09 · Ventas Semanales)'
    };
    await api.cargar();
    ok('llama tablero_mes_resumen con p_token',
       llamadas.length === 1 && !!llamadas[0].p_token,
       JSON.stringify(llamadas));
    const h = api.html();
    ok('pinta título Acumulado del mes', h.indexOf('Acumulado del mes') >= 0, h);
    ok('pinta corte corto (al 15/09)', h.indexOf('al 15/09') >= 0, h);
    ok('pinta porcentaje de attach (35%)', h.indexOf('35%') >= 0, h);
    ok('pinta piezas elegibles (28 de 80 piezas)', h.indexOf('28 de 80 piezas') >= 0, h);
    ok('pinta Oro separado con su número (2)', h.indexOf('Oro') >= 0 && h.indexOf('>2<') >= 0, h);
    ok('pinta Plata separado con su número (7)', h.indexOf('Plata') >= 0 && h.indexOf('>7<') >= 0, h);
    ok('la tarjeta entra en Inicio justo debajo del Assurant',
       content().indexOf('Acumulado del mes') > content().indexOf('Assurant del día'));
    ok('guarda caché en clave prefijada hes1217_mes_tienda',
       !!api.lsGet('hes1217_mes_tienda'));
  }

  // 2. Respuesta vacía: limpia y no pinta nada ni inventa ceros
  {
    respMes = { ok: true, vacio: true };
    await api.cargar();
    ok('con respuesta vacía no pinta la tarjeta', api.html() === '');
    ok('con respuesta vacía limpia caché', !api.lsGet('hes1217_mes_tienda'));
  }

  // 3. Respuesta no autorizada: no pinta nada
  {
    api.reset();
    respMes = { ok: false, error: 'no_autorizado' };
    await api.cargar();
    ok('con no_autorizado no pinta la tarjeta', api.html() === '');
  }

  // 4. Respuesta sin medallero todavía (null): pinta attach y omite caja de tickets
  {
    api.reset();
    respMes = {
      ok: true, vacio: false,
      gar_pzas: 12, gar_elegible: 60, attach_pct: 20.0,
      tickets_oro: null, tickets_plata: null,
      periodo: 'sep 2026'
    };
    await api.cargar();
    const h = api.html();
    ok('sin medallero igual pinta attach (20%)', h.indexOf('20%') >= 0, h);
    ok('sin medallero no inventa ceros en Tickets del mes', h.indexOf('Tickets del mes') < 0, h);
  }

  if(fallos.length){
    console.log('tablero · acumulado del mes: ' + fallos.length + ' fallo(s)');
    fallos.forEach(f => console.log('   · ' + f));
    process.exit(1);
  }
  console.log('tablero · acumulado del mes: attach y tickets Oro/Plata de tienda con candado y sin ceros falsos');
})();
