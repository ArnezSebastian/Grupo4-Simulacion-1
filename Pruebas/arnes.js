const fs=require('fs'), vm=require('vm');
const dir=require('path').join(__dirname,'..','Js')+'/';
function crearAleatorio(semilla){
  let estado=semilla>>>0;
  return function(){
    estado=(estado+0x6D2B79F5)>>>0;
    let t=estado;
    t=Math.imul(t^(t>>>15),t|1);
    t^=t+Math.imul(t^(t>>>7),t|61);
    return ((t^(t>>>14))>>>0)/4294967296;
  };
}
function cargar(semillaAzar){
  const math=Object.create(Math);
  math.random=crearAleatorio(semillaAzar);
  const ctx={console,performance,Math:math,Float32Array,Uint8Array,Uint16Array,Int32Array,Int8Array,Float64Array,Object,Array,Set,Map};
  vm.createContext(ctx);
  for(const f of ['configuracion','funcionesGlobales','zonaActiva','mundoCeldas','campoTermico','simuladorMateriales','simuladorTermico','fisicaJugador','entradaUsuario']){
    vm.runInContext(fs.readFileSync(dir+f+'.js','utf8')+`;globalThis.__${f}=1;`,ctx,{filename:f});
  }
  vm.runInContext('globalThis.EXPORT={CONFIG,MATERIALES,ZonaActiva,MundoCeldas,CampoTermico,SimuladorMateriales,SimuladorTermico,FisicaJugador,EntradaUsuario}',ctx);
  return ctx.EXPORT;
}
function crear(N=128,regionFn=()=>1,puntosExtra=null,ajustar=null,semillaAzar=0x51A7E){
  const E=cargar(semillaAzar); const {CONFIG,MATERIALES}=E; if(ajustar) ajustar(CONFIG,MATERIALES);
  const mundo=new E.MundoCeldas(N,N);
  mundo.configurarTermico(new E.CampoTermico(mundo,CONFIG));
  mundo.inicializadas.fill(255);
  const regiones={regionEn:regionFn};
  const sm=new E.SimuladorMateriales(mundo,regiones,CONFIG,{inicializarZona(){}});
  const puntos=puntosExtra||[{materialId:E.MATERIALES.PIEDRA},{materialId:E.MATERIALES.LAVA}];
  for(let y=0;y<N;y++)for(let x=0;x<N;x++) mundo.fijarRegionIndice(y*N+x, regionFn(x,y));
  const st=new E.SimuladorTermico(mundo,sm,{puntos,version:1},CONFIG);
  const poner=(x,y,m,t)=>{ const i=y*N+x; mundo._escribirIndice(i,m); mundo.termico.inicializarCelda(x,y,i,m); if(t!==undefined) mundo.termico.fijarIndice(i,t); };
  const rect=(x0,y0,x1,y1,m)=>{for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)poner(x,y,m);};
  const contar=m=>{let n=0;for(let i=0;i<mundo.estado.length;i++)if(mundo.estado[i]===m)n++;return n;};
  const paso=(n=1,mat=true)=>{for(let k=0;k<n;k++){ if(mat) sm.actualizar(); st.actualizar(); }};
  return {E,CONFIG,MATERIALES,mundo,sm,st,poner,rect,contar,paso,N,T:new Proxy({}, {get:(_,k)=> k==='length' ? N*N : mundo.termico.obtenerIndice(+k), set:(_,k,v)=>{ mundo.termico.fijarIndice(+k,v); return true; }})};
}
module.exports={crear,crearAleatorio};
