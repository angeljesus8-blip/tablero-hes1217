/* ============================================================
   Horario: gerencia con su PIN abre el modo gerente (30-nov-2026)
   ============================================================
   Corre en cada commit desde `verificar.py`.

   El modo gerente del horario (publicar, encargos, tareas hechas) solo se
   abría con la sesión de CORREO, y escribía directo a las tablas bajo RLS
   (admin_de mira el correo). Con el PIN, el gerente entraba como empleado.
   Desde la Fase 3d (supabase_horario_gerencia_pin.sql):

     1 · Ficha con Admin + llave de su sesión → pregunta al servidor
         (gerencia_ok) y, si dice que sí, abre el modo gerente por el PIN.
     2 · En ese modo TODO va por funciones con la llave: leer y publicar la
         configuración, la lista de encargos, las tareas hechas. NADA directo a
         las tablas (con PIN la RLS no deja y no avisa: cero filas).
     3 · Un asesor (sin Admin) NO pregunta y entra como empleado.
     4 · Si el servidor dice que no, o la función aún no existe, entra como
         empleado — como hasta hoy.
   Datos de mentira: este repo es público.
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'horarios.html'), 'utf8');
const { crearEntorno } = require('./dom.js');

const TOKEN = 'S' + 'e'.repeat(64);
const STORE = JSON.stringify({ store_id:'1217', nombre:'Angelopolis', gas_token:TOKEN, vence:new Date(Date.now() + 3600000).toISOString() });
const EQUIPO = { horaApertura:10, horaCierre:21,
  gerentes:[{ key:'G1', nombre:'ANA GERENTE', cargo:'Gerente de Tienda', emp:'900001', descFijo:5 }],
  asesores:[{ key:'A1', nombre:'CARO ASESORA', cargo:'Asesor', emp:'900003', descFijo:3 }] };

async function arrancarCon({ emp, gerenciaOk }){
  const rpcs = [], tablas = [];
  const supa = { createClient: () => ({
    auth: { getSession: async () => ({ data:{ session:null } }), getUser: async () => ({ data:{ user:null } }), signOut: async () => ({}) },
    from: (t) => { tablas.push(t); const q = { select(){ return q; }, eq(){ return q; }, or(){ return q; }, order(){ return Promise.resolve({ data:[], error:null }); },
                                              maybeSingle: async () => ({ data:null, error:null }), upsert: async () => ({ error:null }) }; return q; },
    rpc: async (fn, args) => {
      rpcs.push({ fn, args });
      if (fn === 'gerencia_ok') return gerenciaOk === 'falta' ? { data:null, error:{ message:'Could not find the function (PGRST202)' } } : { data: gerenciaOk === true, error:null };
      if (fn === 'horario_config_leer') return { data: args.p_clave === 'equipo' ? EQUIPO : null, error:null };
      if (fn === 'horario_config_guardar') return { data:{ ok:true }, error:null };
      if (fn === 'encargos_gerencia_lista') return { data:[], error:null };
      if (fn === 'tareas_hechas_gerencia_lista') return { data:[], error:null };
      if (fn === 'horario_equipo') return { data:{ equipo: EQUIPO, historial:{}, excepciones:{}, semanas_guardadas:{} }, error:null };
      return { data:null, error:null };
    }
  })};
  const ent = crearEntorno({ html, ruta:'/tablero-hes1217/horarios.html',
    ls:{ hes1217_store: STORE, hes1217_role:'asesor', hes1217_empleado: JSON.stringify(emp) }, extras:{ supabase: supa } });
  if (ent.err) return { error: ent.err };
  try { await ent.correr('arrancar()'); } catch (e) { return { error: (e && e.message) || String(e) }; }
  return { ent, rpcs, tablas, puedeEditar: ent.correr('_puedeEditar'), viaPin: ent.correr('_viaPin'), empno: ent.correr('_empno') };
}

(async () => {
  const fallos = [];
  const ok = (t, c, extra) => { if (!c) fallos.push(t + (extra ? ' -> ' + extra : '')); };

  /* 1 y 2 · gerencia con PIN */
  {
    const r = await arrancarCon({ emp:{ empno:'900001', nombre:'ANA GERENTE', puesto:'Gerente de Tienda', admin:true }, gerenciaOk:true });
    ok('1 arranca', !r.error, r.error);
    if (!r.error) {
      const g = r.rpcs.find((x) => x.fn === 'gerencia_ok');
      ok('1 le pregunta al servidor con la llave de su sesión', g && g.args.p_token === TOKEN && g.args.p_store === '1217', JSON.stringify(g));
      ok('1 abre el modo gerente por el PIN', r.puedeEditar === true && r.viaPin === true && r.empno === null, JSON.stringify({ e:r.puedeEditar, p:r.viaPin, n:r.empno }));
      ok('2 la configuración se lee por horario_config_leer con la llave', r.rpcs.some((x) => x.fn === 'horario_config_leer' && x.args.p_token === TOKEN));
      await r.ent.correr("guardarConfig('semanas_guardadas', { s: 1 })");
      const gu = r.rpcs.find((x) => x.fn === 'horario_config_guardar');
      ok('2 publicar va por horario_config_guardar con la llave', gu && gu.args.p_token === TOKEN && gu.args.p_clave === 'semanas_guardadas');
      await r.ent.correr('cargarEncargos()');
      ok('2 los encargos de gerencia se leen por encargos_gerencia_lista', r.rpcs.some((x) => x.fn === 'encargos_gerencia_lista' && x.args.p_token === TOKEN));
      await r.ent.correr('cargarTareasHechas()');
      ok('2 las tareas hechas se leen por tareas_hechas_gerencia_lista', r.rpcs.some((x) => x.fn === 'tareas_hechas_gerencia_lista' && x.args.p_token === TOKEN));
      ok('2 y NADA fue directo a las tablas', r.tablas.length === 0, r.tablas.join(','));
      /* 30-nov-2026, foto de Ángel: «esta cuenta no tiene ficha de empleado». En modo gerente `_empno` va vacío, pero los
         recordatorios son de la PERSONA: salen del número de su sesión de PIN, sin preguntar por un correo que no hay. */
      await r.ent.correr('_avisos.activo = false; prepararAvisos_()');
      ok('2 los avisos saben de quién es el celular (el número de su sesión)', r.ent.correr('_avisos.id') === '1217-900001' && r.ent.correr('_avisos.sinFicha') === false,
         JSON.stringify({ id: r.ent.correr('_avisos.id'), sin: r.ent.correr('_avisos.sinFicha') }));
    }
  }

  /* 3 · un asesor no pregunta y entra como empleado */
  {
    const r = await arrancarCon({ emp:{ empno:'900003', nombre:'CARO ASESORA', puesto:'Asesor', admin:false }, gerenciaOk:true });
    ok('3 un asesor ni pregunta', !r.error && !r.rpcs.some((x) => x.fn === 'gerencia_ok'), r.error);
    ok('3 y entra como empleado', !r.error && r.puedeEditar === false && r.empno === '900003');
  }

  /* 4 · el servidor dice que no, o la función no existe: como empleado */
  for (const [caso, val] of [['dice que no', false], ['aún no existe', 'falta']]) {
    const r = await arrancarCon({ emp:{ empno:'900001', nombre:'ANA GERENTE', puesto:'Gerente de Tienda', admin:true }, gerenciaOk:val });
    ok('4 si el servidor ' + caso + ', entra como empleado (como hasta hoy)', !r.error && r.puedeEditar === false && r.viaPin === false && r.empno === '900001', r.error || JSON.stringify({ e:r.puedeEditar, n:r.empno }));
  }

  if (fallos.length) { console.error('FALLA · horario_gerencia_pin:\n  - ' + fallos.join('\n  - ')); process.exit(1); }
  console.log('horario gerencia pin: gerencia abre el modo gerente con su PIN y todo va por funciones con la llave; el asesor y el «no» del servidor, como empleado');
})();
