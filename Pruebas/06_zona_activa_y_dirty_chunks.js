const {crear}=require('./arnes');
const assert=require('assert');
// Dos escenarios idénticos (A a la izquierda, B a la derecha). La zona activa sigue al "jugador": primero A, después B.
function prueba(fino){
  const N=400, H=128;
  const w=crear(N,(x,y)=> y<100 ? 1 : 2, null);
  const {MATERIALES:M,mundo,T,st,sm,CONFIG}=w;
  if(fino) mundo.configurarProcesamientoPorDirtyChunks(true);
  st.campo.materialDeRegion.fill(0); st.campo.materialDeRegion[2]=M.PIEDRA; st.campo.materialDeRegion[3]=M.LAVA;
  const montar=(x0)=>{                                   // piscina + 1 celda de piedra + lago de lava + una columna de arena en el aire
    w.rect(x0,100,x0+60,N,M.LAVA);
    w.rect(x0,98,x0+60,100,M.PIEDRA);
    w.rect(x0+10,86,x0+50,98,M.AGUA);
    w.rect(x0-2,86,x0,100,M.PIEDRA); w.rect(x0+60,86,x0+62,100,M.PIEDRA);
    w.rect(x0+25,40,x0+35,50,M.ARENA);                  // arena en el aire: cae si se la simula
  };
  montar(50); montar(300);
  // activar todo como lo haría el juego (en fino hay que marcar las celdas)
  for(let y=0;y<H;y++)for(let x=0;x<N;x++){const i=y*N+x; if(mundo.estado[i]!==M.NADA) mundo.activarIndice(i);}
  for(let b=0;b<mundo.bloquesAncho*mundo.bloquesAlto;b++) mundo.termico.activarBloque(b);

  const aguaMax=(x0)=>{let m=0;for(let y=86;y<98;y++)for(let x=x0+10;x<x0+50;x++)if(mundo.estado[y*N+x]===M.AGUA)m=Math.max(m,T[y*N+x]);return m;};
  const arenaY=(x0)=>{let s=0,n=0;for(let y=0;y<H;y++)for(let x=x0+25;x<x0+35;x++)if(mundo.estado[y*N+x]===M.ARENA){s+=y;n++;}return n?s/n:-1;};
  const vapor=(x0)=>{let n=0;for(let y=0;y<H;y++)for(let x=x0;x<x0+62;x++){const m=mundo.estado[y*N+x];if(m===M.VAPOR||m===M.BURBUJA_AGUA)n++;}return n;};
  const frames=(n)=>{for(let f=0;f<n;f++){sm.actualizar();st.actualizar();}};
  const estado=(t)=>console.log(`  ${t.padEnd(34)} A: agua ${aguaMax(50).toFixed(0).padStart(4)}°C vapor ${String(vapor(50)).padStart(3)} arena y=${arenaY(50).toFixed(0).padStart(3)} | B: agua ${aguaMax(300).toFixed(0).padStart(4)}°C vapor ${String(vapor(300)).padStart(3)} arena y=${arenaY(300).toFixed(0).padStart(3)} | dormidos mat=${mundo.bloquesDormidos} térm=${mundo.termico.bloquesDormidos}`);

  console.log(`\n== Dirty Chunks Fino: ${fino?'ACTIVADO':'desactivado'} ==`);
  estado('inicio (sin zona)');
  mundo.zona.definir(0,0,200,H);                        // el jugador está cerca de A (zona = x 0..200)
  frames(300); estado('300 frames, zona sobre A');
  assert.ok(arenaY(50)>80,`fino=${fino}: la arena de A no cayó dentro de la zona activa`);
  assert.ok(arenaY(300)<60,`fino=${fino}: la arena distante de B avanzó fuera de la zona activa`);
  frames(600); estado('900 frames, zona sobre A');
  mundo.zona.definir(200,0,400,H);                      // el jugador viaja a B
  frames(300); estado('300 frames, zona sobre B');
  assert.ok(arenaY(300)>80,`fino=${fino}: la arena de B no se reactivó al entrar en la zona`);
  frames(600); estado('900 frames, zona sobre B');
  mundo.zona.liberar();                                 // (editor) sin zona: todo vuelve a contar
  frames(60); estado('zona liberada');
}
prueba(false); prueba(true);
