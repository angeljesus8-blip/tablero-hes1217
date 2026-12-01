/* ============================================================
   Admin → Equipo con la SESIÓN del gerente (PIN o correo ligado) — 30-nov-2026
   ============================================================
   Corre en cada commit desde `verificar.py`.

   Ángel: «ni con mi correo ni con mi PIN puedo agregarles correo a los
   integrantes del equipo; solo con el correo de tienda». La tabla solo deja
   escribir a la cuenta dueña. Ahora Equipo lee y guarda por funciones del
   servidor (equipo_admin_lista / equipo_cambiar / equipo_alta) que deciden
   por la sesión. Aquí se prueba la pantalla:

     1 · Con la sesión del PIN, la lista llega por equipo_admin_lista (con la
         llave), sin pedir correo, y el alta se enseña.
     2 · ✎ Correo, Dar Admin y Agregar guardan por las funciones, con la llave,
         y la lista se actualiza con lo que devuelve el servidor.
     3 · Los «no» del servidor se dicen claro (último Admin, a ti mismo, correo
         repetido, sin permiso).
     4 · Si la función aún no existe (SQL sin pegar), se sigue al camino de
         siempre: la cuenta de tienda escribe directo, como hasta hoy.
   Datos de mentira: este repo es público.
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
const { crearEntorno } = require('./dom.js');

const TOKEN = 'S' + 'd'.repeat(64);
const STORE = { store_id:'1217', nombre:'Angelopolis', gas_url:'', gas_token:TOKEN, vendedores:[], vence:new Date(Date.now() + 3600000).toISOString() };
const EQUIPO = [
  { id:1, empno:'100010', nombre:'Jorge Medina Rejón',   puesto:'Gerente de Tienda',    activo:true, admin:true,  email:null, user_id:null },
  { id:2, empno:'100020', nombre:'Elena Navarro Gálvez', puesto:'Subgerente de Tienda', activo:true, admin:true,  email:null, user_id:null },
  { id:3, empno:'100030', nombre:'María Fuentes Bravo',  puesto:'Asesor de Tienda',     activo:true, admin:false, email:null, user_id:null }];

function abrir(o){
  const llamadas = [], directas = [];
  const supa = { createClient: () => ({
    auth: { getSession: async () => ({ data:{ session:null }, error:null }) },
    rpc: async (fn, args) => {
      llamadas.push({ fn, args });
      if (o.falta && /^equipo_(admin_lista|cambiar|alta)$/.test(fn)) return { data:null, error:{ message:'Could not find the function public.' + fn + ' (PGRST202)' } };
      if (fn === 'equipo_admin_lista') return { data: JSON.parse(JSON.stringify(EQUIPO)), error:null };
      if (fn === 'equipo_cambiar') {
        if (o.rechazo) return { data:{ ok:false, error:o.rechazo }, error:null };
        const f = Object.assign({}, EQUIPO.find((x) => x.id === args.p_id));
        if (args.p_campo === 'email') f.email = args.p_valor || null;
        else if (args.p_campo === 'puesto') f.puesto = args.p_valor;
        else f[args.p_campo] = args.p_valor === 'true';
        return { data:{ ok:true, fila:f }, error:null };
      }
      if (fn === 'equipo_alta') return { data:{ ok:true, fila:{ id:9, empno:args.p_empno, nombre:args.p_nombre, puesto:args.p_puesto, activo:true, admin:!!args.p_admin, email:args.p_email || null, user_id:null } }, error:null };
      if (fn === 'equipo_divergencias') return { data:[], error:null };
      if (fn === 'admin_de') return { data:false, error:null };
      return { data:null, error:null };
    },
    from: (t) => ({
      select: () => ({ eq: () => ({ order: () => ({ order: async () => ({ data:[], error:null }) }) }) }),
      update: (c) => { directas.push({ t, c }); return { eq: async () => ({ error:null }) }; }
    })
  })};
  const ent = crearEntorno({ html, ruta:'/t/admin.html',
    ls:{ hes1217_store: JSON.stringify(STORE), hes1217_empleado: JSON.stringify({ empno:'100010', nombre:'Jorge Medina Rejón', admin:true }) },
    extras:{ supabase: supa } });
  return { ent, llamadas, directas };
}

(async () => {
  const fallos = [];
  const ok = (t, c, extra) => { if(!c) fallos.push(t + (extra ? ' -> ' + extra : '')); };

  /* 1 y 2 */
  {
    const { ent, llamadas, directas } = abrir({});
    ok('admin.html carga', !ent.err, ent.err);
    await ent.correr('cargarEquipo()');
    const l = llamadas.find((x) => x.fn === 'equipo_admin_lista');
    ok('la lista llega por la sesión, con la llave', l && l.args.p_token === TOKEN && ent.correr('_equipoViaSesion') === true, JSON.stringify(l));
    ok('pinta al equipo y enseña el alta, sin pedir correo', /María Fuentes Bravo/.test(ent.htmlDe('equipoLista')) && ent.el('equipoAltaCard').style.display === '');
    ent.caja.prompt = () => 'Elena@Prueba.mx';
    ent.caja.confirm = () => true;
    await ent.correr('editarCorreo(2)');
    let c = llamadas.find((x) => x.fn === 'equipo_cambiar');
    ok('✎ Correo guarda por equipo_cambiar con la llave', c && c.args.p_campo === 'email' && c.args.p_valor === 'elena@prueba.mx' && c.args.p_token === TOKEN, JSON.stringify(c));
    ok('…y la lista muestra el correo', /elena@prueba\.mx/.test(ent.htmlDe('equipoLista')));
    await ent.correr("cambiarEquipo(3,'admin',true)");
    c = llamadas.filter((x) => x.fn === 'equipo_cambiar').pop();
    ok('Dar Admin guarda por equipo_cambiar', c && c.args.p_campo === 'admin' && c.args.p_valor === 'true');
    ent.el('nuevoEmpNo').value = '100040'; ent.el('nuevoEmpNombre').value = 'Luis Bermúdez'; ent.el('nuevoEmpPuesto').value = 'Asesor de Tienda';
    ent.el('nuevoEmpAdmin').checked = false; ent.el('nuevoEmpEmail').value = '';
    await ent.correr('altaEmpleado()');
    const a = llamadas.find((x) => x.fn === 'equipo_alta');
    ok('Agregar guarda por equipo_alta con la llave', a && a.args.p_empno === '100040' && a.args.p_token === TOKEN);
    ok('…y nadie escribió directo a la tabla', directas.length === 0, JSON.stringify(directas));
    ok('el alta ofrece Fieldmaster', /Fieldmaster/.test(ent.el('nuevoEmpPuesto').innerHTML || ''));
  }

  /* 2-bis · ✎ Puesto (1-dic-2026) */
  {
    const { ent, llamadas, directas } = abrir({});
    let dicho = '';
    ent.caja.toast = (m) => { dicho = m; };
    await ent.correr('cargarEquipo()');
    ok('cada ficha trae el botón ✎ Puesto', /editarPuesto\(3\)/.test(ent.htmlDe('equipoLista')));
    ent.caja.prompt = () => '6';
    await ent.correr('editarPuesto(3)');
    const c = llamadas.filter((x) => x.fn === 'equipo_cambiar').pop();
    ok('✎ Puesto (6) guarda «Fieldmaster» por equipo_cambiar con la llave', c && c.args.p_campo === 'puesto' && c.args.p_valor === 'Fieldmaster' && c.args.p_token === TOKEN, JSON.stringify(c));
    ok('…y la lista ya dice Fieldmaster', /Fieldmaster/.test(ent.htmlDe('equipoLista')));
    const antes = llamadas.length;
    for (const malo of ['9', '0', 'abc', '2x']) { ent.caja.prompt = () => malo; await ent.correr('editarPuesto(3)'); }
    ok('un número fuera de la lista no llama al servidor y se explica', llamadas.length === antes && /solo el número/.test(dicho), dicho);
    ent.caja.prompt = () => null;
    await ent.correr('editarPuesto(3)');
    ok('Cancelar no hace nada', llamadas.length === antes && directas.length === 0);
  }
  for (const [rechazo, texto] of [['tu_puesto', /Tu propio puesto/], ['campo_invalido', /Falta pegar supabase_equipo_gerencia/]]) {
    const { ent } = abrir({ rechazo });
    let dicho = '';
    ent.caja.toast = (m) => { dicho = m; };
    ent.caja.prompt = () => '3';
    await ent.correr('cargarEquipo()');
    await ent.correr('editarPuesto(2)');
    ok('✎ Puesto: el «' + rechazo + '» se dice claro', texto.test(dicho), dicho);
  }

  /* 3 · los «no» del servidor */
  for (const [rechazo, texto] of [['ultimo_admin', /último acceso a Admin/], ['a_ti_mismo', /a ti mismo/], ['correo_repetido', /ya lo tiene alguien/], ['sin_permiso', /del gerente/]]) {
    const { ent } = abrir({ rechazo });
    let dicho = '';
    ent.caja.toast = (m) => { dicho = m; };
    ent.caja.prompt = () => 'x@prueba.mx';
    ent.caja.confirm = () => true;
    await ent.correr('cargarEquipo()');
    await ent.correr('editarCorreo(3)');
    ok('el «' + rechazo + '» del servidor se dice claro', texto.test(dicho), dicho);
  }

  /* 4 · sin el SQL: el camino de siempre */
  {
    const { ent, directas } = abrir({ falta:true });
    await ent.correr('cargarEquipo()');
    ok('sin la función, no se toma la vía de la sesión', ent.correr('_equipoViaSesion') === false);
    await ent.correr("_equipo = [{ id:3, empno:'100030', nombre:'María Fuentes Bravo', activo:true, admin:false }, { id:1, empno:'100010', nombre:'Jorge', activo:true, admin:true }]");
    ent.caja.confirm = () => true;
    await ent.correr("cambiarEquipo(3,'admin',true)");
    ok('…y guarda directo a la tabla, como hasta hoy', directas.length === 1 && directas[0].t === 'empleados', JSON.stringify(directas));
  }

  if(fallos.length){
    console.error('FALLA · admin_equipo_sesion:\n  - ' + fallos.join('\n  - '));
    process.exit(1);
  }
  console.log('admin equipo: el gerente lo maneja con su PIN o su correo ligado, por funciones del servidor; sin el SQL, como antes');
})();
