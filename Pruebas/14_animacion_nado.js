const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { crear } = require('./arnes');

const raiz = path.join(__dirname, '..');
const atlas = JSON.parse(fs.readFileSync(path.join(raiz, 'Personajes', 'Nuevo_Minero', 'jugador_atlas.json'), 'utf8'));

// --- 1. El atlas trae la animación bien definida ---
const def = atlas.meta.animaciones.nadar;
assert.ok(def, 'el atlas no define la animación "nadar"');
assert.strictEqual(def.bucle, false, '"nadar" debe reproducirse una sola vez por brazada');
assert.strictEqual(def.fps, 8);
assert.deepStrictEqual(atlas.animations.nadar, ['nadar_0', 'nadar_1', 'nadar_2', 'nadar_3', 'nadar_4', 'nadar_5']);
for (const cuadro of atlas.animations.nadar) assert.ok(atlas.frames[cuadro], `falta el cuadro ${cuadro}`);

// --- 2. Clases reales del juego (FSM, estados y los métodos reales de VistaJugador) ---
const ctx = { console, Math, Map, Object, Array, Number, Error };
vm.createContext(ctx);
const archivos = ['Estado', 'EstadoReposo', 'EstadoCorrer', 'EstadoSaltar', 'EstadoCaer', 'EstadoAterrizar', 'EstadoMirarArriba',
    'EstadoMirarAbajo', 'EstadoPicar', 'EstadoPicarArriba', 'EstadoPicarAbajo', 'EstadoNadar', 'FSM', 'vistaJugador'];
for (const f of archivos) vm.runInContext(fs.readFileSync(path.join(raiz, 'Js', f + '.js'), 'utf8'), ctx, { filename: f });
vm.runInContext('globalThis.EXPORT = { FSM, VistaJugador }', ctx);
const { FSM, VistaJugador } = ctx.EXPORT;

function crearEscena() {
    // VistaJugador real, sin PIXI: sólo se simula la textura del sprite (el nombre del cuadro que se está mostrando).
    const vista = Object.create(VistaJugador.prototype);
    vista.cuerpo = { texture: null };
    vista.recursos = { spritesheet: { animations: atlas.animations }, animaciones: atlas.meta.animaciones };
    vista.animacionActual = null; vista.cuadrosAnimacion = null; vista.fpsAnimacion = 0; vista.repetirAnimacion = false;
    vista.tiempoAnimacionMs = 0; vista.indiceCuadro = 0; vista.animacionTerminada = false;

    const fsm = new FSM(vista, 500, 150);
    fsm.iniciar();
    const jugador = { enSuelo: false, enAgua: true, enLiquido: true, vx: 0, vy: 20, miradaVertical: 0 };
    const intencion = { mover: 0, mirarVertical: 0, saltar: false, picar: false, correr: false };
    const objetivo = { hayImpacto: false };
    const dt = 1000 / 60;
    const frames = (n, alVer) => {
        for (let i = 0; i < n; i++) {
            fsm.actualizar(jugador, intencion, objetivo, dt);
            if (alVer) alVer(vista.cuerpo.texture, fsm.estadoActual.nombre);
        }
    };
    return { vista, fsm, jugador, intencion, frames, cuadro: () => vista.cuerpo.texture, estado: () => fsm.estadoActual.nombre };
}

// --- 3. Cayendo en el agua sin tocar Espacio: se queda en el primer cuadro de nado ---
{
    const e = crearEscena();
    const vistos = new Set();
    e.frames(120, (t) => vistos.add(t));
    assert.strictEqual(e.estado(), 'nadar');
    assert.deepStrictEqual([...vistos], ['nadar_0'], 'cayendo en el agua el sprite debe quedarse en nadar_0');
}

// --- 4. Una brazada por presión: recorre los 6 cuadros, vuelve al primero y no se repite aunque se mantenga Espacio ---
{
    const e = crearEscena();
    e.frames(10);
    e.intencion.saltar = true;
    const vistos = new Set();
    e.frames(60, (t) => vistos.add(t));                     // 1 s: la brazada dura 6/8 = 0,75 s
    assert.deepStrictEqual([...vistos].sort(), atlas.animations.nadar.slice().sort(), 'la brazada no pasó por los 6 cuadros');
    assert.strictEqual(e.cuadro(), 'nadar_0', 'al terminar la brazada debe volver al primer cuadro');

    const despues = new Set();
    e.frames(180, (t) => despues.add(t));                   // 3 s más con Espacio mantenido
    assert.deepStrictEqual([...despues], ['nadar_0'], 'mantener Espacio no debe repetir la brazada');
    assert.strictEqual(e.estado(), 'nadar');
}

// --- 5. Soltar y volver a presionar hace otra brazada ---
{
    const e = crearEscena();
    e.intencion.saltar = true; e.frames(60);
    e.intencion.saltar = false; e.frames(10);
    assert.strictEqual(e.cuadro(), 'nadar_0');
    e.intencion.saltar = true; e.frames(10);                // ~167 ms: ya va por el cuadro 1
    assert.notStrictEqual(e.cuadro(), 'nadar_0', 'volver a presionar Espacio no inició otra brazada');
    // Presionar a mitad de una brazada la reinicia
    e.intencion.saltar = false; e.frames(2);
    e.intencion.saltar = true; e.frames(1);
    assert.strictEqual(e.cuadro(), 'nadar_0', 'una presión nueva debe reiniciar la brazada desde el primer cuadro');
}

// --- 6. Llegar al agua ya con Espacio apretado cuenta como presión nueva ---
{
    const e = crearEscena();
    e.jugador.enAgua = false; e.jugador.enLiquido = false; e.jugador.vy = 60;
    e.intencion.saltar = true;
    e.frames(80);
    assert.notStrictEqual(e.estado(), 'nadar');
    e.jugador.enAgua = true; e.jugador.enLiquido = true;
    e.frames(20);
    assert.strictEqual(e.estado(), 'nadar');
    assert.notStrictEqual(e.cuadro(), 'nadar_0', 'entrando al agua con Espacio apretado debía brazear de inmediato');
}

// --- 7. Tocar tierra firme sale del nado, sin la animación de aterrizar ---
{
    const e = crearEscena();
    e.frames(30);
    e.jugador.enSuelo = true; e.jugador.vy = 0;
    e.frames(1);
    assert.strictEqual(e.estado(), 'reposo', 'al tocar el fondo debía pasar a reposo (sin aterrizar)');
    e.jugador.vx = 30;
    e.frames(1);
    assert.strictEqual(e.estado(), 'correr');
}

// --- 8. Salir del agua: se conserva un instante y luego salta o cae ---
{
    const e = crearEscena();
    e.frames(30);
    e.jugador.enAgua = false; e.jugador.enLiquido = false; e.jugador.vy = 40;
    e.frames(5);
    assert.strictEqual(e.estado(), 'nadar', 'al rozar la superficie no debe parpadear');
    e.frames(20);
    assert.strictEqual(e.estado(), 'caer');

    const f = crearEscena();
    f.frames(30);
    f.jugador.enAgua = false; f.jugador.enLiquido = false; f.jugador.vy = -50;
    f.frames(20);
    assert.strictEqual(f.estado(), 'saltar', 'saliendo del agua hacia arriba debe pasar a la animación de salto');

    // Un rebote corto en la superficie (vuelve al agua antes de la histéresis) no reinicia el nado
    const g = crearEscena();
    g.intencion.saltar = true; g.frames(30);
    const antes = g.cuadro();
    g.jugador.enAgua = false; g.jugador.enLiquido = false; g.frames(4);
    g.jugador.enAgua = true; g.jugador.enLiquido = true; g.frames(1);
    assert.strictEqual(g.estado(), 'nadar');
    assert.notStrictEqual(antes, undefined);
}

// --- 9. En lava (líquido, pero no agua) no se usa el nado ---
{
    const e = crearEscena();
    e.jugador.enAgua = false;               // enLiquido sigue en true
    e.jugador.enSuelo = true; e.frames(1);  // arranca desde el suelo
    e.jugador.enSuelo = false;
    e.intencion.saltar = true;
    const estados = new Set();
    e.frames(150, (t, s) => estados.add(s));
    assert.ok(!estados.has('nadar'), 'en la lava no debe aparecer la animación de nado');
}

// --- 10. La física marca enAgua sólo en agua (no en lava ni en el aire) ---
{
    const w = crear(128);
    const { MATERIALES: M, E, CONFIG } = w;
    w.rect(0, 60, 128, 100, M.AGUA);
    w.rect(0, 100, 128, 128, M.LAVA);
    const fisica = new E.FisicaJugador(w.mundo, { hayMuroEntre() { return false; } }, CONFIG.jugador);
    const nuevo = (y) => ({
        x: 60, y, ancho: 7, alto: 12, vx: 0, vy: 0, enSuelo: false, enLiquido: false, enAgua: false,
        get centroX() { return this.x + this.ancho / 2; }, get centroY() { return this.y + this.alto / 2; }
    });
    const intencion = { mover: 0, mirarVertical: 0, saltar: false, picar: false, correr: false };

    const aire = nuevo(20); fisica.actualizar(aire, intencion, 1 / 60);
    assert.strictEqual(aire.enAgua, false); assert.strictEqual(aire.enLiquido, false);

    const agua = nuevo(70); fisica.actualizar(agua, intencion, 1 / 60);
    assert.strictEqual(agua.enAgua, true, 'en el agua enAgua debe ser true'); assert.strictEqual(agua.enLiquido, true);

    const lava = nuevo(104); fisica.actualizar(lava, intencion, 1 / 60);
    assert.strictEqual(lava.enLiquido, true, 'la lava sigue siendo líquido para la física');
    assert.strictEqual(lava.enAgua, false, 'en la lava enAgua debe ser false');
}

console.log('14_animacion_nado: ok');
