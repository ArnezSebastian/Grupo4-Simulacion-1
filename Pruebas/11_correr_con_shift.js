const assert=require('assert');
const {crear}=require('./arnes');

function velocidadFinal(mover,correr){
  const w=crear(200);
  const {MATERIALES:M,E,CONFIG}=w;
  w.rect(0,40,200,41,M.PIEDRA);
  const regiones={hayMuroEntre(){return false;}};
  const fisica=new E.FisicaJugador(w.mundo,regiones,CONFIG.jugador);
  const jugador={
    x:mover>0?20:150,y:28,ancho:7,alto:12,
    vx:0,vy:0,enSuelo:true,enLiquido:false
  };
  const intencion={mover,mirarVertical:0,saltar:false,picar:false,correr};
  for(let frame=0;frame<60;frame++) fisica.actualizar(jugador,intencion,1/60);
  return jugador.vx;
}

const velocidadNormal=velocidadFinal(1,false);
const velocidadCorriendo=velocidadFinal(1,true);
const velocidadCorriendoIzquierda=velocidadFinal(-1,true);
assert.strictEqual(velocidadCorriendo,velocidadNormal*2,'Shift no duplicó la velocidad horizontal');
assert.strictEqual(velocidadCorriendoIzquierda,-velocidadCorriendo,'correr a la izquierda no aplicó la misma velocidad');

const entrada=Object.create(crear(2).E.EntradaUsuario.prototype);
entrada.modo='juego';
entrada.mouse={pantallaX:-1,pantallaY:-1,dentro:false};
entrada.intencion={mover:0,mirarVertical:0,saltar:false,picar:false,correr:false,mouseX:-1,mouseY:-1,mouseValido:false};
entrada.teclas=new Set(['KeyD','ShiftRight']);
entrada.botonIzquierdoPresionado=false;
assert.strictEqual(entrada.leerIntencionJugador().correr,true,'Shift derecho no activó correr');
entrada.teclas=new Set(['ArrowLeft','ShiftLeft']);
assert.strictEqual(entrada.leerIntencionJugador().correr,true,'Shift izquierdo no activó correr');
assert.strictEqual(entrada.intencion.mover,-1,'Shift interfirió con el movimiento a la izquierda');

console.log(`OK: andar ${velocidadNormal} celdas/s; correr ±${velocidadCorriendo} celdas/s.`);
