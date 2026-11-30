/* ============================================================
   El bloqueo por demasiados intentos se dice, y no se salta
   ============================================================
   26-nov-2026 (Fase 0 del plan del login). Corre en cada commit desde
   `verificar.py`. Portada de odemás (2-oct-2026), donde ya estaba probada.

   30-nov-2026 (PIN personal, Fase 2): ya no se entra con el número solo sino
   con número + PIN (`login_pin`). El límite por IP es el mismo y llega de dos
   formas: como ERROR `demasiados_intentos` (la puerta vieja) o como respuesta
   `{ ok:false, error:'demasiados_intentos' }` (la nueva, que no lanza para que
   el fallo quede anotado). Las dos se tienen que decir en pantalla.

     1 · Con el bloqueo, la pantalla lo dice.
     2 · La pantalla NO tiene ya ningún camino viejo: ni `login_empleado` (el
         número solo), ni `login_asesor` (el PIN de tienda), ni leer `tiendas`.
         Cualquiera de los tres sería entrar sin PIN.
     3 · Un número o PIN equivocado dice «PIN incorrecto», sin revelar cuál de
         los dos falló (los números son conocidos).
     4 · Horarios no confunde el bloqueo con «no te han dado de alta».
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path');
const { crearEntorno } = require('./dom.js');
const raiz = path.join(__dirname, '..');
const fallos = [];
const ok = (t, c, extra) => { if(!c) fallos.push(t + (extra ? ' -> ' + extra : '')); };

(async () => {
  const html = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');

  function entorno(respuesta){
    const llamadas = [];
    const sbFalso = {
      rpc: (fn, args) => { llamadas.push(fn); return Promise.resolve(fn === 'login_pin' ? respuesta : { data: null, error: null }); },
      from: () => { llamadas.push('from(tiendas)'); return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null }) }) }) }) }; },
      auth: { getSession: () => Promise.resolve({ data: { session: null } }),
              onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }) }
    };
    // Número de mentira (este repo es público), ya recordado por el teléfono.
    const ent = crearEntorno({ html, ruta: '/t/index.html', ls: { hes1217_numero: '100001' },
      extras: { supabase: { createClient: () => sbFalso } } });
    return { ent, llamadas };
  }

  /* 1 · Bloqueado: como error (puerta vieja) y como respuesta (puerta nueva) */
  for (const [como, resp] of [['como error', { data: null, error: { code: 'P0001', message: 'demasiados_intentos' } }],
                              ['como respuesta', { data: { ok: false, error: 'demasiados_intentos' }, error: null }]]) {
    const { ent, llamadas } = entorno(resp);
    ok('index.html arranca', !ent.err, ent.err);
    if(ent.err) continue;
    ent.correr('initSB(); pantallaEntrada()');
    await ent.correr("pinVal = '482913'; pinCheck()");
    const msg = ent.el('pinErr').textContent;
    ok('el bloqueo se dice en pantalla (' + como + ')', /Demasiados intentos/.test(msg), msg);
    /* 2 · Ningún camino viejo */
    ok('no se usa login_empleado (el número solo ya no abre)', llamadas.indexOf('login_empleado') < 0, llamadas.join(','));
    ok('ni login_asesor (el PIN de tienda)', llamadas.indexOf('login_asesor') < 0, llamadas.join(','));
    ok('ni se lee tiendas directo', llamadas.indexOf('from(tiendas)') < 0, llamadas.join(','));
  }
  ok('el código de la pantalla ya no llama login_empleado ni login_asesor',
     !/rpc\(\s*'login_(empleado|asesor)'/.test(html));

  /* 3 · Equivocado: no revela si fue el número o el PIN */
  {
    const { ent } = entorno({ data: { ok: false, error: 'pin_incorrecto', quedan: 4 }, error: null });
    if(!ent.err){
      ent.correr('initSB(); pantallaEntrada()');
      await ent.correr("pinVal = '999999'; pinCheck()");
      const msg = ent.el('pinErr').textContent;
      ok('equivocado dice «PIN incorrecto» y cuántos intentos quedan', /PIN incorrecto/.test(msg) && /4 intentos/.test(msg), msg);
    }
  }

  /* 4 · Horarios, a la vista. Es la copia de horario-semanal: si falla aquí,
     el arreglo se hizo en un solo lado (deploy.ps1 publica los dos). */
  {
    const h = fs.readFileSync(path.join(raiz, 'horarios.html'), 'utf8');
    ok('Horarios distingue el bloqueo de «no reconozco ese número»',
       /resp\.error && \/demasiados_intentos\/\.test\(resp\.error\.message/.test(h));
  }

  if(fallos.length){
    console.error('FALLA · login_limite:\n  - ' + fallos.join('\n  - '));
    process.exit(1);
  }
  console.log('login: el bloqueo por intentos se dice (como error y como respuesta), y no queda ningún camino para entrar sin PIN');
})();
