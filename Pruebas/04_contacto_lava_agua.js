const {crear}=require('./arnes');
const assert=require('assert');
// Agua y lava en contacto dentro de la misma región: el muro de Voronoi no debe bloquear el calor.
const w=crear(128,()=>1); const {MATERIALES:M,mundo,T,st,sm,N}=w;
w.rect(20,100,108,128,M.LAVA);
w.rect(20,70,108,100,M.AGUA);
w.rect(0,60,20,128,M.PIEDRA); w.rect(108,60,128,128,M.PIEDRA);
for(let b=0;b<mundo.bloquesAncho*mundo.bloquesAlto;b++){mundo.activarBloque(b);mundo.termico.activarBloque(b);}
const aguaInicial=w.contar(M.AGUA); let primerVapor=-1; let maxTemperaturaAgua=20;
for(let f=1;f<=7200;f++){
  sm.actualizar(); st.actualizar();
  const vapor=w.contar(M.VAPOR)+w.contar(M.BURBUJA_AGUA);
  if(primerVapor<0&&vapor>0) primerVapor=f;
  for(let i=0;i<mundo.estado.length;i++) if(mundo.estado[i]===M.AGUA) maxTemperaturaAgua=Math.max(maxTemperaturaAgua,T[i]);
  if(f===1||f===30||f===120||f%1200===0) console.log(`${(f/60).toFixed(1).padStart(5)}s agua=${w.contar(M.AGUA)} vapor=${vapor} lava=${w.contar(M.LAVA)} roca=${w.contar(M.ROCA)} cristal=${w.contar(M.CRISTAL)} bloquesT=${mundo.termico.cantidadBloquesActivos} T(60,99)=${T[99*N+60].toFixed(0)} T(60,100)=${T[100*N+60].toFixed(0)} T(60,101)=${T[101*N+60].toFixed(0)}`);
}
assert.ok(primerVapor>0, 'el contacto térmico no produjo vapor');
assert.ok(maxTemperaturaAgua>=100, `el agua no alcanzó su umbral de ebullición: ${maxTemperaturaAgua} °C`);
assert.ok(w.contar(M.AGUA)<aguaInicial, 'el agua no cambió de fase pese al contacto térmico');
console.log(`OK: primer vapor ${(primerVapor/60).toFixed(1)} s; máxima temperatura del agua ${maxTemperaturaAgua.toFixed(1)} °C`);
