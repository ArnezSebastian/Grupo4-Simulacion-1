const {crear}=require('./arnes');
const assert=require('assert');
// piedra al otro lado de un muro intacto: una cámara de lava no debe calentarla ni fundirla
module.exports=function(ajustar,etiqueta,seg=180){
  const w=crear(200,(x,y)=> x<60?2 : 1, null, CONFIG=>{
    if(ajustar)ajustar(CONFIG);
    CONFIG.termico.recuperacionAireRegion=0;
  });
  const {MATERIALES:M,mundo,T,st,sm,N,CONFIG}=w;
  const temperaturaBase=CONFIG.termico.temperaturaAmbiente;
  st.campo.materialDeRegion.fill(0); st.campo.materialDeRegion[2]=M.PIEDRA; st.campo.materialDeRegion[3]=M.LAVA;
  w.rect(0,60,60,200,M.LAVA); w.rect(60,60,200,200,M.PIEDRA);
  for(let y=60;y<200;y++)for(let x=60;x<200;x++)mundo.termico.fijarIndice(y*N+x,temperaturaBase);
  for(let b=0;b<mundo.bloquesAncho*mundo.bloquesAlto;b++){mundo.activarBloque(b);mundo.termico.activarBloque(b);}
  const base=w.contar(M.LAVA); let primera=-1; const filas=[];
  const maxX=()=>{let mx=0;for(let y=60;y<200;y++)for(let x=60;x<200;x++)if(mundo.estado[y*N+x]===M.LAVA||mundo.estado[y*N+x]===M.ROCA){mx=Math.max(mx,x-59);}return mx;};
  for(let f=1;f<=seg*60;f++){ sm.actualizar(); st.actualizar();
    const nuevas=w.contar(M.LAVA)-base+w.contar(M.ROCA);
    if(primera<0&&nuevas>0)primera=f;
    if([1,3,5,10,30,60,120,180].some(s=>f===s*60)) filas.push(`${(f/60).toFixed(0)}s: fundidas=${nuevas} (lava ${w.contar(M.LAVA)-base>=0?'+':''}${w.contar(M.LAVA)-base}, roca ${w.contar(M.ROCA)}) profundidad=${maxX()} celdas`);
  }
  for(let y=60;y<200;y++)for(let x=60;x<200;x++){
    const material=mundo.estado[y*N+x];
    assert.ok(material===M.PIEDRA,`${etiqueta}: el muro no aisló la celda (${x}, ${y})`);
    assert.ok(Math.abs(T[y*N+x]-temperaturaBase)<1e-3,`${etiqueta}: el calor cruzó el muro en (${x}, ${y})`);
  }
  console.log(`[${etiqueta}] 1ª celda fundida: ${primera<0?'nunca':(primera/60).toFixed(2)+' s'}`); filas.forEach(x=>console.log('   '+x));
};
if(require.main===module) module.exports(null,'config actual');
