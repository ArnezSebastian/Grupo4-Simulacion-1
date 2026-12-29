const assert=require('assert');
const {crear,crearAleatorio}=require('./arnes');
// 1) conservación de energía y principio del máximo con piedra + aire, sin fases ni fuente
{
  const w=crear(96); const {MATERIALES:M,mundo,T,st,E,CONFIG}=w;
  w.rect(0,0,96,96,M.PIEDRA);
  w.rect(30,30,50,50,M.ARENA); // heterogéneo
  const minimaInicial=Math.min(
    CONFIG.termico.materiales[M.PIEDRA].temperatura,
    CONFIG.termico.materiales[M.ARENA].temperatura
  );
  for(let y=40;y<56;y++)for(let x=40;x<56;x++) T[y*96+x]=400; // caliente pero bajo umbrales de piedra(1050)/arena 750
  mundo.termico.activarCelda(48,48); mundo.termico.activarCelda(35,35);
  const cap=mundo.termico.capacidad;
  const energia=()=>{let e=0;for(let i=0;i<T.length;i++)e+=T[i]*cap[mundo.estado[i]];return e;};
  const e0=energia();
  for(let k=0;k<3000;k++){ st.actualizar(); }
  let mn=1e9,mx=-1e9; for(let i=0;i<T.length;i++){mn=Math.min(mn,T[i]);mx=Math.max(mx,T[i]);}
  const errorRelativo=Math.abs(energia()-e0)/Math.abs(e0);
  assert.ok(errorRelativo<1e-5,`la energía cambió demasiado: error relativo ${errorRelativo}`);
  assert.ok(Number.isFinite(mn)&&Number.isFinite(mx),'la temperatura contiene valores no finitos');
  assert.ok(mn>=minimaInicial-1e-3,`la temperatura cayó por debajo de la mínima inicial: ${mn}`);
  assert.ok(mx<=400+1e-3,`se excedió la temperatura máxima inicial: ${mx}`);
  console.log('T1 OK: energía rel.',errorRelativo.toExponential(2),'min',mn.toFixed(3),'max',mx.toFixed(2),'bloques activos',mundo.termico.cantidadBloquesActivos);
}
// 2) estabilidad con ruido extremo aire/lava/agua
{
  const w=crear(96); const {MATERIALES:M,mundo,T,st,CONFIG}=w; const ids=[0,2,3,4,5,7,9];
  const azar=crearAleatorio(0xE57AB1E);
  for(let y=0;y<96;y++)for(let x=0;x<96;x++){const m=ids[(azar()*ids.length)|0]; w.poner(x,y,m, azar()*100+20);}
  for(let b=0;b<9;b++)mundo.termico.activarBloque(b);
  for(let k=0;k<600;k++) st.actualizar();
  let mn=1e9,mx=-1e9,noFinitos=0; for(let i=0;i<T.length;i++){ if(!Number.isFinite(T[i]))noFinitos++; mn=Math.min(mn,T[i]);mx=Math.max(mx,T[i]);}
  const minimaEstabilidad=Math.min(CONFIG.termico.temperaturaAmbiente,CONFIG.termico.aireSegunRegion[M.PIEDRA]);
  assert.strictEqual(noFinitos,0,'la temperatura contiene valores no finitos');
  assert.ok(mn>=minimaEstabilidad-1e-3&&mx<=120+1e-3,`temperaturas fuera del rango ${minimaEstabilidad}..120 °C: ${mn}..${mx}`);
  console.log('T2 OK: ruido -> min',mn.toFixed(2),'max',mx.toFixed(2),'valores no finitos',noFinitos);
}
