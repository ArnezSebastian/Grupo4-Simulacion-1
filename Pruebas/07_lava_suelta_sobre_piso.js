const {crear}=require('./arnes');
const assert=require('assert');
// Un charco de lava SUELTA (sin cámara magmática detrás) cae sobre un piso. ¿Qué tan visible es la reacción?
function charco(piso, etiqueta, ajustar){
  const N=160;
  const w=crear(N,()=>1,null,ajustar); const {MATERIALES:M,mundo,T,st,sm}=w;
  st.campo.materialDeRegion.fill(0); st.campo.materialDeRegion[2]=M.PIEDRA;      // la región no es de lava: la lava no tiene fuente
  w.rect(0,100,N,N,piso);                                                          // piso (apoyado en el borde del mundo)
  w.rect(60,90,100,96,M.LAVA);                                                     // charco 40x6 que cae sobre el piso
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){const i=y*N+x; if(mundo.estado[i]!==M.NADA) mundo.activarIndice(i);}
  for(let b=0;b<mundo.bloquesAncho*mundo.bloquesAlto;b++) mundo.termico.activarBloque(b);
  const filas=[]; let primera=-1; const base=w.contar(piso);
  for(let f=1;f<=60*40;f++){ sm.actualizar(); st.actualizar();
    const perdido=base-w.contar(piso);
    if(primera<0&&perdido>0)primera=f;
    if([1,2,5,10,20,40].some(s=>f===s*60)) filas.push(`${(f/60).toFixed(0)}s: piso transformado=${perdido} lava=${w.contar(M.LAVA)} roca=${w.contar(M.ROCA)} cristal=${w.contar(M.CRISTAL)}`);
  }
  assert.ok(primera>0,`${etiqueta}: el piso no reaccionó a la lava`);
  assert.ok(w.contar(M.LAVA)<240,`${etiqueta}: la lava no se enfrió ni cambió de fase`);
  assert.ok(w.contar(M.ROCA)+w.contar(M.CRISTAL)>0,`${etiqueta}: no se formó roca ni cristal`);
  console.log(`[${etiqueta}] 1ª celda transformada: ${(primera/60).toFixed(2)} s`); filas.forEach(x=>console.log('   '+x));
}
charco(3,'charco de lava sobre PIEDRA');     // PIEDRA=3
charco(2,'charco de lava sobre ARENA');      // ARENA=2
charco(5,'charco de lava sobre TIERRA');     // TIERRA=5
