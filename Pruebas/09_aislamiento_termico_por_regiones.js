const assert = require('assert');
const { crear } = require('./arnes');

const N = 64;
const w = crear(N, x => x < 32 ? 2 : 1);
const { MATERIALES: M, mundo, st, T, CONFIG } = w;
const temperaturaPiedra = CONFIG.termico.materiales[M.PIEDRA].temperatura;

w.rect(0, 0, N, N, M.PIEDRA);
w.rect(24, 16, 32, 48, M.LAVA);
st.campo.materialDeRegion.fill(0);
st.campo.materialDeRegion[2] = M.PIEDRA;
st.campo.materialDeRegion[3] = M.LAVA;

for (let bloque = 0; bloque < mundo.bloquesAncho * mundo.bloquesAlto; bloque++) {
  mundo.termico.activarBloque(bloque);
}

for (let frame = 0; frame < 180; frame++) st.actualizar();

for (let y = 0; y < N; y++) {
  for (let x = 32; x < N; x++) {
    assert.strictEqual(T[y * N + x], temperaturaPiedra, `el calor cruzó el muro en (${x}, ${y})`);
  }
}
assert.strictEqual(st._toca(31, 32, M.PIEDRA), false, 'el contacto térmico ignoró el muro cerrado');

assert.strictEqual(mundo.abrirPasaje(31, 32), true);
assert.strictEqual(st._toca(31, 32, M.PIEDRA), true, 'el pasaje abierto no habilitó el contacto');

for (let frame = 0; frame < 120; frame++) st.actualizar();

assert(
  T[32 * N + 32] > temperaturaPiedra,
  'el calor no llegó a la región vecina después de abrir el pasaje'
);
console.log('OK: el muro aisló el calor y el pasaje abierto conectó ambas regiones.');
