const {crear}=require('./arnes');
const assert=require('assert');
const w=crear(96,()=>1); const {MATERIALES:M,mundo,T,st,sm,N}=w;
w.rect(0,80,64,96,M.LAVA);                          // piscina de lava bajo la arena y la tierra
w.rect(64,80,78,96,M.PIEDRA);                       // suelo independiente para la gota
w.rect(64,60,65,80,M.PIEDRA); w.rect(77,60,78,80,M.PIEDRA); // contiene la gota sin mezclarla con la piscina
w.rect(10,76,30,80,M.ARENA);
w.rect(40,76,60,80,M.TIERRA);
w.rect(70,60,72,62,M.LAVA);
for(let b=0;b<mundo.bloquesAncho*mundo.bloquesAlto;b++){mundo.activarBloque(b);mundo.termico.activarBloque(b);}
const gota0=T[60*N+70];
for(let f=1;f<=600;f++){ sm.actualizar(); st.actualizar();
  if(f===5||f===30||f===120||f===600) console.log(`f${f}: cristal=${w.contar(M.CRISTAL)} arena=${w.contar(M.ARENA)} tierra=${w.contar(M.TIERRA)}`);}
// Buscar la lava o roca resultante de la gota dentro de su compartimento.
let mx=-1,my=-1,temperaturaGota=-Infinity;
for(let y=60;y<80;y++)for(let x=65;x<77;x++){
  const material=mundo.estado[y*N+x];
  if((material===M.LAVA||material===M.ROCA)&&T[y*N+x]>temperaturaGota){mx=x;my=y;temperaturaGota=T[y*N+x];}
}
assert.ok(w.contar(M.CRISTAL)>0,'la arena no se transformó en cristal sobre la lava');
assert.ok(w.contar(M.TIERRA)<20*4,'la tierra no reaccionó al calor de la piscina');
assert.ok(my>60&&temperaturaGota>20,`no se encontró la gota caliente después de caer (posición ${mx},${my}, ${temperaturaGota} °C)`);
console.log(`gota: nació a ${gota0.toFixed(0)}°C, ahora en (${mx},${my}) a ${temperaturaGota.toFixed(0)}°C (se llevó su calor al caer)`);
console.log('aire sobre la lava a 3 celdas:',T[77*N+50].toFixed(0),'°C | a 10 celdas:',T[70*N+50].toFixed(0),'°C | piedra/aire lejos:',T[40*N+5].toFixed(0),'°C');
