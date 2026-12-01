/* ============================================================
   Admin → Equipo → 🔑 PIN del equipo (30-nov-2026)
   ============================================================
   Corre en cada commit desde `verificar.py`.

   Ángel: «tengo que poder generar códigos de la app sin depender del SQL».
   El servidor ya decide quién puede (es_gerencia_, probado en
   sql_pin_diario.mjs). Aquí se prueba la PANTALLA:

     1 · Con la sesión del PIN: lee el equipo con `equipo_lista` mandando la
         llave de la sesión y QUIÉN soy; no hace falta el correo.
     2 · «Código de alta» manda la llave y el número de esa persona, y enseña
         el código UNA vez, con su nombre y que vence; no lo guarda en ningún lado.
     3 · Si el servidor dice «sin_permiso», se dice claro (no un error genérico).
     4 · El SQL sin pegar se dice con su nombre.
     5 · «Cerrar sesiones» pregunta antes y manda la llave y el número.
     6 · Un nombre con HTML se pinta como texto.
   Datos de mentira: este repo es público.
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
const { crearEntorno } = require('./dom.js');

const TOKEN = 'S' + 'b'.repeat(64);
const STORE = { store_id:'1217', nombre:'Angelopolis', gas_url:'', gas_token:TOKEN, vendedores:[], vence:new Date(Date.now() + 3600000).toISOString() };
const EQUIPO = [
  { id:1, empno:'100001', nombre:'Jorge Medina Rejón',   puesto:'asesor',     activo:true,  admin:false },
  { id:2, empno:'100002', nombre:'Elena Navarro Gálvez', puesto:'subgerente', activo:true,  admin:true },
  { id:3, empno:'100009', nombre:'Ana Quiroga',          puesto:'asesor',     activo:false, admin:false }];

function abrir(o){
  const llamadas = [];
  const supa = { createClient: () => ({
    auth: { getSession: async () => ({ data:{ session:null }, error:null }) },
    rpc: async (fn, args) => {
      llamadas.push({ fn, args });
      if (o.falta) return { data:null, error:{ message:'Could not find the function public.' + fn + ' in the schema cache (PGRST202)' } };
      if (fn === 'equipo_lista') return { data: o.equipo || EQUIPO, error:null };
      if (fn === 'alta_pin_generar') return { data: o.sinPermiso ? { ok:false, error:'sin_permiso' } : { ok:true, codigo:'04718263', vence:new Date(Date.now() + 86400000).toISOString() }, error:null };
      if (fn === 'sesiones_cerrar_de') return { data:{ ok:true, cerradas:2 }, error:null };
      return { data:null, error:null };
    },
    from: () => ({ select: () => ({ eq: async () => ({ data:[], error:null }) }) })
  })};
  const ent = crearEntorno({ html, ruta:'/t/admin.html',
    ls:{ hes1217_store: JSON.stringify(STORE), hes1217_empleado: JSON.stringify({ empno:'100002', nombre:'Elena Navarro Gálvez', admin:true }) },
    extras:{ supabase: supa } });
  return { ent, llamadas };
}

(async () => {
  const fallos = [];
  const ok = (t, c, extra) => { if(!c) fallos.push(t + (extra ? ' -> ' + extra : '')); };

  /* 1 y 2 */
  {
    const { ent, llamadas } = abrir({});
    ok('admin.html carga', !ent.err, ent.err);
    await ent.correr('cargarPines()');
    const l = llamadas.find((x) => x.fn === 'equipo_lista');
    ok('lee el equipo con la llave de la sesión y quién soy', l && l.args.p_token === TOKEN && l.args.p_quien === '100002', JSON.stringify(l));
    const lista = ent.htmlDe('pinesLista');
    ok('pinta a los activos con su botón', /Jorge Medina Rejón/.test(lista) && /Código de alta/.test(lista));
    ok('no pinta a los dados de baja', !/Ana Quiroga/.test(lista));
    await ent.correr("pinCodigo('100001')");
    const g = llamadas.find((x) => x.fn === 'alta_pin_generar');
    ok('genera con la llave y el número de esa persona', g && g.args.p_token === TOKEN && g.args.p_empno === '100001' && g.args.p_store === '1217', JSON.stringify(g));
    const caja = ent.htmlDe('pinesCodigo');
    ok('enseña el código, con su nombre y que vence', /0471 8263/.test(caja) && /Jorge Medina Rejón/.test(caja) && /vence/.test(caja), caja);
    ok('el código no se guarda en el teléfono', !Object.values(ent.LS).some((v) => String(v).includes('04718263')));
  }

  /* 3 · sin permiso */
  {
    const { ent } = abrir({ sinPermiso:true });
    let dicho = '';
    ent.caja.toast = (m) => { dicho = m; };
    await ent.correr('cargarPines()'); await ent.correr("pinCodigo('100001')");
    ok('sin permiso se dice claro', /Solo gerencia/.test(dicho), dicho);
    ok('…y no enseña ningún código', !/\d{4} \d{4}/.test(ent.htmlDe('pinesCodigo')));
  }

  /* 4 · SQL sin pegar */
  {
    const { ent } = abrir({ falta:true });
    let dicho = '';
    ent.caja.toast = (m) => { dicho = m; };
    await ent.correr("_pinEquipo = [{ empno:'100001', nombre:'x', activo:true }]; pinCodigo('100001')");
    ok('el SQL sin pegar se dice con su nombre', /supabase_pin_diario\.sql/.test(dicho), dicho);
  }

  /* 5 · cerrar sesiones */
  {
    const { ent, llamadas } = abrir({});
    let preguntado = '', dicho = '';
    ent.caja.confirm = (m) => { preguntado = m; return true; };
    ent.caja.toast = (m) => { dicho = m; };
    await ent.correr('cargarPines()'); await ent.correr("pinCerrar('100001')");
    const c = llamadas.find((x) => x.fn === 'sesiones_cerrar_de');
    ok('pregunta antes de cerrar', /Jorge Medina Rejón/.test(preguntado), preguntado);
    ok('cierra con la llave y el número', c && c.args.p_token === TOKEN && c.args.p_empno === '100001');
    ok('dice cuántas cerró', /2 sesión/.test(dicho), dicho);
  }

  /* 6 · nombre hostil */
  {
    const { ent } = abrir({ equipo:[{ id:9, empno:'100001', nombre:'<img src=x onerror=alert(1)>', puesto:'"><b>', activo:true, admin:false }] });
    await ent.correr('cargarPines()');
    const h = ent.htmlDe('pinesLista');
    ok('un nombre con HTML se pinta como texto', !/<img/.test(h) && /&lt;img/.test(h), h.slice(0, 200));
  }

  /* 7 · Equipo: cada fila trae «✎ Correo» (sin él no había forma de ligar un correo a una ficha; Fase 3b) */
  {
    const i = html.indexOf('function pintarEquipo()'), fila = i < 0 ? '' : html.slice(i, html.indexOf('\nfunction ', i + 10));
    ok('Equipo trae el botón ✎ Correo en cada fila', fila.includes("onclick=\"editarCorreo(' + e.id + ')\">✎ Correo"), fila.slice(0, 80));
  }

  if(fallos.length){
    console.error('FALLA · admin_pines:\n  - ' + fallos.join('\n  - '));
    process.exit(1);
  }
  console.log('admin pines: con la sesión del PIN se lee el equipo, el código se enseña una vez y no se guarda, y el sin permiso se dice');
})();
