/* ============================================================
   Un ADENDUM no se guarda con el nombre de su CEA original
   ============================================================
   19-dic-2026. Corre en cada commit desde `verificar.py`.

   El ADENDUM 60 del CEA 326 (4 SKU) se leía como «CEA 326». La base
   reemplaza un CEA completo al volver a subirlo, así que subirlo borró las
   38 promos del original y Captura se quedó sin ellas.

   Las dos muestras salen de los PDF reales, sin prosa ni firmas.
   Otro admin.html para los cebos: node pruebas/cea_adendum.js ruta
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path');
const admin = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'admin.html'), 'utf8');
const muestra = f => JSON.parse(fs.readFileSync(path.join(__dirname, 'cea', f), 'utf8'));
const { crearEntorno } = require('./dom.js');
const fallos = [];
const ok = (t, c, extra) => { if(!c) fallos.push(t + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); };
const ent = crearEntorno({
  html: admin, ruta: '/t/admin.html',
  ls: { hes1217_store: JSON.stringify({ store_id:'1217', nombre:'Angelopolis', gas_token:'t', vendedores:[] }),
        hes1217_role: 'gerente' }
});
if(ent.err){ console.log('cea adéndum: admin.html no cargó -> ' + ent.err); process.exit(1); }
ent.correr('_ceaItemsPDF = async function(){ return __items; }');
const leer = async (items, nombre) => {
  ent.caja.__items = items;
  return ent.correr('_ceaTablaPDF({ name: ' + JSON.stringify(nombre) + ' })');
};

(async () => {
  const ori = muestra('cea326_items.json'), ade = muestra('cea326_adendum60_items.json');
  const o = await leer(ori, 'CEA_HUAWEI_326.pdf');
  const a = await leer(ade, 'ADENDUM_60_CEA_HUAWEI_326.pdf');
  ok('original · se llama CEA 326', o.cea.cea === 'CEA 326', o.cea);
  ok('original · 38 SKU', o.rows.length === 38, o.rows.length);
  ok('adéndum · se llama CEA 326 ADENDUM 60', a.cea.cea === 'CEA 326 ADENDUM 60', a.cea);
  ok('adéndum · conserva número y fecha, que deciden quién manda', a.cea.cea_num === 326 && a.cea.cea_fecha === '2026-12-11', a.cea);
  ok('adéndum · 4 SKU a $15,999 del 11-dic al 6-ene', a.rows.length === 4 &&
     a.rows.every(r => r.pp === '15,999.00' && r.d1 === '2026-12-11' && r.d2 === '2027-01-06'), a.rows);

  const r1 = await leer(ade, 'descarga.pdf');
  ok('adéndum con el archivo renombrado', r1.cea.cea === 'CEA 326 ADENDUM 60', r1.cea);

  const r2 = await leer(ori, 'ADENDUM_61_CEA_HUAWEI_326.pdf');
  ok('si el documento no lo dice, vale el nombre del archivo', r2.cea.cea === 'CEA 326 ADENDUM 61', r2.cea);

  const n = (f, nom) => ent.correr('_ceaAdendum(' + JSON.stringify(f) + ',' + JSON.stringify(nom || '') + ')');
  [['5 de noviembre de 2026 ADENDUM 58 CEA HUAWEI 281 LISTADO', '', ' ADENDUM 58'],
   ['Adéndum 12 al CEA HUAWEI 300 PROMOCIONES', '', ' ADENDUM 12'],
   ['ADENDUM CEA HUAWEI 300 PROMOCIONES', '', ' ADENDUM'],
   ['1 de enero de 2027 CEA HUAWEI 330 PROMOCIONES', 'CEA HUAWEI 330.pdf', ''],
   ['1 de enero de 2027 CEA HUAWEI 330 PROMOCIONES ' + 'x '.repeat(80) + 'sustituye al ADENDUM 60 CEA HUAWEI 326', '', '']
  ].forEach(c => ok('nombre · ' + c[0].slice(0, 60), n(c[0], c[1]) === c[2], n(c[0], c[1])));

  if(fallos.length){
    console.log('cea adéndum: ' + fallos.length + ' fallo(s)');
    fallos.forEach(f => console.log('   · ' + f));
    process.exit(1);
  }
  console.log('cea adéndum: el ADENDUM 60 se guarda aparte y no reemplaza las 38 del CEA 326');
})().catch(e => { console.log('cea adéndum: la prueba reventó -> ' + (e && e.stack)); process.exit(1); });
