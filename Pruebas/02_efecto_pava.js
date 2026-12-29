const {crear}=require('./arnes');
const assert=require('assert');
function escenario(nombre, capaPiedra, frames){
  const w=crear(128,()=>1,[{materialId:6}]); const {MATERIALES:M,mundo,T,st,sm,N}=w;
  const yTecho=100-capaPiedra;
  w.rect(30,70,100,100,M.PIEDRA);                 // roca bajo la piscina
  w.rect(40,yTecho-12,90,yTecho,M.AGUA);          // piscina excavada
  w.rect(40,60,90,yTecho-12,M.NADA);
  w.rect(20,100,108,128,M.LAVA);                  // lago de lava en la misma región
  for(let b=0;b<mundo.bloquesAncho*mundo.bloquesAlto;b++){mundo.activarBloque(b);mundo.termico.activarBloque(b);}
  const reg=[]; let primera=-1; const aguaInicial=w.contar(M.AGUA);
  const tAgua=()=>{let mx=0;for(let y=0;y<N;y++)for(let x=0;x<N;x++){if(mundo.estado[y*N+x]===M.AGUA)mx=Math.max(mx,T[y*N+x]);}return mx;};
  let tmax=0,tsum=0;
  for(let f=1;f<=frames;f++){
    const t0=performance.now(); sm.actualizar(); st.actualizar(); const ms=performance.now()-t0; tsum+=ms; tmax=Math.max(tmax,ms);
    if(primera<0 && w.contar(M.VAPOR)+w.contar(M.BURBUJA_AGUA)>0) primera=f;
    if(f%(frames/6)===0) reg.push(`f${String(f).padStart(5)} (${(f/60).toFixed(0)}s): aguaMax=${tAgua().toFixed(0)}°C agua=${w.contar(M.AGUA)} vapor=${w.contar(M.VAPOR)+w.contar(M.BURBUJA_AGUA)} lava=${w.contar(M.LAVA)} roca=${w.contar(M.ROCA)} piedra=${w.contar(M.PIEDRA)} bloquesT=${mundo.termico.cantidadBloquesActivos}`);
  }
  const aguaFinal=w.contar(M.AGUA);
  assert.ok(primera>0&&primera<=frames,`${nombre}: no se observó vapor dentro del tiempo simulado`);
  assert.ok(aguaFinal<aguaInicial,`${nombre}: el agua no perdió celdas por evaporación (${aguaFinal}/${aguaInicial})`);
  console.log(`\n== ${nombre} ==  1er vapor: ${primera<0?'nunca':(primera/60).toFixed(1)+' s'}  ms/frame prom=${(tsum/frames).toFixed(3)} max=${tmax.toFixed(2)}`);
  reg.forEach(r=>console.log(r));
}
escenario('Agua / 1 celda de piedra / lava (misma región)',1,3600);
escenario('Agua a 5 celdas de la lava',5,3600);
escenario('Agua a 12 celdas de la lava',12,7200);
