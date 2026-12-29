const assert=require('assert');
const {crear}=require('./arnes');

function probarHumedad(procesamientoFino){
  const N=64;
  const w=crear(N,()=>1,null,CONFIG=>{
    CONFIG.materiales.probabilidadFlujoHorizontalAgua=0;
    CONFIG.materiales.presupuestoMs=1000;
  });
  const {MATERIALES:M,mundo,sm}=w;
  if(procesamientoFino) mundo.configurarProcesamientoPorDirtyChunks(true);

  const superficies=[
    [5,M.TIERRA],
    [10,M.ARENA],
    [15,M.PIEDRA],
    [20,M.ROCA],
    [25,M.ROCA,120],
    [30,M.LAVA],
    [35,M.MURO],
    [40,M.CRISTAL]
  ];
  for(const [x,material,temperatura] of superficies){
    w.poner(x-1,11,M.MURO); w.poner(x+1,11,M.MURO);
    w.poner(x-1,12,M.MURO); w.poner(x,12,M.MURO); w.poner(x+1,12,M.MURO);
    w.poner(x,11,material,temperatura);
    w.poner(x,10,M.AGUA);
  }
  w.poner(44,11,M.MURO); w.poner(46,11,M.MURO);
  w.poner(45,11,M.PIEDRA); w.poner(45,12,M.PIEDRA); w.poner(45,10,M.AGUA);
  for(let i=0;i<mundo.estado.length;i++){
    if(mundo.estado[i]!==M.NADA) mundo.activarIndice(i);
  }
  sm.actualizar();

  for(const [x,material,temperatura] of superficies){
    const humedad=mundo.humedad[11*N+x];
    if([M.TIERRA,M.ARENA,M.PIEDRA,M.ROCA].includes(material)&&(!temperatura||temperatura<=80)){
      assert.strictEqual(humedad,255,`el material ${material} no se humedeció con agua en x=${x}`);
    }else{
      assert.strictEqual(humedad,0,`el material ${material} no debería mojarse en x=${x}`);
    }
  }
  assert.strictEqual(mundo.humedad[12*N+45],0,'la humedad pasó más allá de la superficie en contacto con el agua');

  const indiceTierra=11*N+5;
  const indiceAgua=10*N+5;
  const humedadInicial=mundo.humedad[indiceTierra];
  mundo._escribirIndice(indiceAgua,M.NADA);
  mundo.activarIndice(indiceTierra);
  sm.actualizar();
  assert.ok(mundo.humedad[indiceTierra]<humedadInicial,'la humedad no empezó a secarse al retirar el agua');

  for(let frame=0;frame<300&&mundo.humedad[indiceTierra]>0;frame++) sm.actualizar();
  assert.strictEqual(mundo.humedad[indiceTierra],0,'la superficie no terminó de secarse');
}

probarHumedad(false);
probarHumedad(true);

const w=crear(32,(x)=>x<16?1:2,null,CONFIG=>{
  CONFIG.materiales.probabilidadFlujoHorizontalAgua=0;
  CONFIG.materiales.presupuestoMs=1000;
});
const {MATERIALES:M,mundo,sm}=w;
w.poner(15,10,M.PIEDRA);
w.poner(16,10,M.AGUA);
w.poner(16,11,M.MURO);
mundo.activarIndice(15+10*32);
mundo.activarIndice(16+10*32);
sm.actualizar();
assert.strictEqual(mundo.humedad[10*32+15],0,'el agua humedeció a través de un muro divisor cerrado');
console.log('OK: superficies porosas húmedas, roca volcánica fría habilitada, exclusiones y secado verificados.');
