const assert = require('assert');
const { crear } = require('./arnes');

const N = 64;
const regiones = (x) => x < N / 2 ? 1 : 2;
const w = crear(N, regiones, [
    { materialId: 2 },
    { materialId: 3 }
], CONFIG => {
    CONFIG.termico.recuperacionAireRegion = 0.2;
});
const { MATERIALES: M, mundo, st, T } = w;

function inicializarAire(x, materialRegion, regionId) {
    const y = 10;
    const indice = y * N + x;
    mundo._escribirIndice(indice, M.NADA);
    mundo.fijarRegionIndice(indice, regionId);
    mundo.termico.inicializarCelda(x, y, indice, M.NADA, materialRegion);
    return indice;
}

const arena = inicializarAire(8, M.ARENA, 1);
const piedra = inicializarAire(40, M.PIEDRA, 2);
assert.strictEqual(T[arena], 30, 'el aire de una región arenosa no tomó su temperatura inicial');
assert.strictEqual(T[piedra], 16, 'el aire de una región pétrea no tomó su temperatura inicial');

const indiceTierra = 12 * N + 8;
mundo._escribirIndice(indiceTierra, M.TIERRA);
mundo.termico.inicializarCelda(8, 12, indiceTierra, M.TIERRA);
assert.strictEqual(T[indiceTierra], 23, 'la tierra no tomó su temperatura propia al inicializarse');

mundo.termico.confirmarInicializacion();
for (const indice of [arena, piedra]) {
    mundo.termico.fijarIndice(indice, 20);
    mundo.termico.activarIndice(indice);
}
for (let i = 0; i < 12; i++) st.actualizar();

assert.ok(T[arena] > 20, 'el aire arenoso no repuso su temperatura objetivo');
assert.ok(T[piedra] < 20, 'el aire de piedra no repuso su temperatura objetivo');
assert.ok(T[arena] <= 30, 'la reposición del aire arenoso sobrepasó el objetivo');
assert.ok(T[piedra] >= 16, 'la reposición del aire de piedra sobrepasó el objetivo');

console.log('OK: temperaturas propias de materiales y regiones, con clima ambiental persistente.');
