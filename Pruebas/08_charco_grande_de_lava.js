const {crear}=require('./arnes');
const assert=require('assert');
// Charco grande de lava SUELTA (sin fuente) en una cavidad de piedra. ¿La frontera se enfría de golpe? ¿Cuánta piedra derrite?
function pool(ajustar,etiqueta,seg=60){
  const N=200; const w=crear(N,()=>1,null,ajustar); const {MATERIALES:M,mundo,st,sm}=w;
  const T=mundo.termico; st.campo.materialDeRegion.fill(0); st.campo.materialDeRegion[2]=M.PIEDRA;
  w.rect(0,60,N,N,M.PIEDRA);                       // macizo de piedra
  w.rect(70,60,130,80,M.LAVA);                     // charco 60x20 = 1200 celdas, sobre la piedra (cavidad abierta arriba)
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){const i=y*N+x; if(mundo.estado[i]!==M.NADA) mundo.activarIndice(i);}
  for(let b=0;b<mundo.bloquesAncho*mundo.bloquesAlto;b++) mundo.termico.activarBloque(b);
  const base=w.contar(M.PIEDRA); const out=[]; let primera=-1;
  const frontera=()=>{ // T media y mínima de las celdas de lava pegadas a piedra
    let s=0,n=0,mn=1e9; for(let y=1;y<N-1;y++)for(let x=1;x<N-1;x++){ if(mundo.estado[y*N+x]!==M.LAVA)continue;
      let toca=false; for(const[dx,dy]of[[1,0],[-1,0],[0,1],[0,-1]]) if(mundo.estado[(y+dy)*N+x+dx]===M.PIEDRA) toca=true;
      if(toca){const t=mundo.termico.obtener(x,y); s+=t;n++; if(t<mn)mn=t;} } return n?{media:s/n,minima:mn,celdas:n}:null; };
  let ultimaFund=0,ultimaFrontera=null;
  for(let f=1;f<=seg*60;f++){ sm.actualizar(); st.actualizar(); const fund=base-w.contar(M.PIEDRA); if(primera<0&&fund>0)primera=f;
    if(f===seg*60){ultimaFund=fund;ultimaFrontera=frontera();}
    if([1,3,10,30,60].some(s=>s===f/60)) {
      const datosFrontera=frontera();
      out.push(`${f/60}s: piedra fundida=${fund} lava=${w.contar(M.LAVA)} roca=${w.contar(M.ROCA)} T frontera media/mín=${datosFrontera?`${datosFrontera.media.toFixed(0)}/${datosFrontera.minima.toFixed(0)}`:'-'}`);
    } }
  assert.ok(primera>0,`${etiqueta}: el charco no inició la fusión de piedra`);
  assert.ok(ultimaFund>0,`${etiqueta}: no se fundió piedra al final de la simulación`);
  assert.ok(ultimaFrontera&&ultimaFrontera.celdas>0,`${etiqueta}: no se midió la frontera térmica al final`);
  assert.ok(Number.isFinite(ultimaFrontera.media)&&Number.isFinite(ultimaFrontera.minima),`${etiqueta}: la frontera contiene temperaturas no finitas`);
  console.log(`[${etiqueta}] 1ª fusión ${(primera/60).toFixed(2)} s`); out.forEach(o=>console.log('    '+o));
}
module.exports=pool;
if(require.main===module) pool(null,'config actual');
