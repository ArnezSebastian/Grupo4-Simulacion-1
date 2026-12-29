const assert = require('assert');
const { crear } = require('./arnes');

function crearEscenario() {
    const w = crear(512);
    const { MATERIALES: M, mundo, E, CONFIG } = w;
    w.rect(0, 40, 512, 41, M.PIEDRA);
    const fisica = new E.FisicaJugador(w.mundo, { hayMuroEntre() { return false; } }, CONFIG.jugador);
    const jugador = {
        x: 20, y: 28, ancho: 7, alto: 12, vx: 0, vy: 0,
        enSuelo: true, enLiquido: false
    };
    const intencion = {
        mover: 1, mirarVertical: 0, saltar: false, picar: false, correr: true
    };
    const paso = (segundos) => {
        const frames = Math.round(segundos * CONFIG.jugador.pasoFisicaHz);
        for (let frame = 0; frame < frames; frame++) fisica.actualizar(jugador, intencion, 1 / 60);
    };
    return { CONFIG, fisica, intencion, jugador, paso };
}

const w = crearEscenario();
w.paso(3.2);
assert.strictEqual(w.fisica.estamina, 0, 'el sprint no agotó la estamina tras varios segundos');
assert.strictEqual(w.fisica.sprintBloqueado, true, 'el sprint no quedó bloqueado al agotarse');

const velocidadNormal = w.CONFIG.jugador.velocidad;
w.paso(0.5);
assert.ok(Math.abs(w.jugador.vx - velocidadNormal) < 1e-6, 'el sprint siguió acelerando con estamina agotada');
assert.strictEqual(w.fisica.estamina, 0, 'la estamina se recuperó durante el bloqueo inicial');

w.intencion.correr = false;
w.intencion.mover = 0;
w.paso(3);
assert.ok(w.fisica.estamina >= w.CONFIG.jugador.estamina.minimaParaReanudarSprint,
    'la estamina no alcanzó el umbral mínimo en reposo');
assert.strictEqual(w.fisica.sprintBloqueado, false, 'el sprint siguió bloqueado tras recuperar el mínimo');

const quieto = crearEscenario();
quieto.paso(3.2);
quieto.intencion.correr = false;
quieto.intencion.mover = 0;
quieto.paso(3);

const movimiento = crearEscenario();
movimiento.paso(3.2);
movimiento.intencion.correr = false;
movimiento.intencion.mover = 1;
movimiento.paso(3);

assert.ok(quieto.fisica.estamina > movimiento.fisica.estamina,
    'la recuperación en reposo no fue más rápida que al moverse');

const shiftMantenido = crearEscenario();
shiftMantenido.fisica.estamina = 0;
shiftMantenido.fisica.sprintBloqueado = true;
shiftMantenido.fisica.demoraRecuperacionEstamina = 0;
assert.strictEqual(
    shiftMantenido.fisica._actualizarEstamina(shiftMantenido.jugador, shiftMantenido.intencion, 2.5),
    false,
    'el sprint se reanudó automáticamente al alcanzar el umbral mientras Shift seguía presionada'
);
assert.strictEqual(shiftMantenido.fisica.requiereSoltarShift, true,
    'no se pidió soltar Shift tras alcanzar el umbral con la tecla mantenida');

shiftMantenido.intencion.correr = false;
shiftMantenido.fisica._actualizarEstamina(shiftMantenido.jugador, shiftMantenido.intencion, 1 / 60);
shiftMantenido.intencion.correr = true;
assert.strictEqual(
    shiftMantenido.fisica._actualizarEstamina(shiftMantenido.jugador, shiftMantenido.intencion, 1 / 60),
    true,
    'el sprint no se reanudó después de soltar y volver a pulsar Shift'
);

console.log('OK: sprint consume energía, se bloquea al agotarse y recupera más rápido en reposo.');
