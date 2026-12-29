// Difunde el calor entre celdas y aplica los cambios de estado que dependen de la temperatura.
//
// Cada paso, cada celda se mezcla con sus 8 vecinos:
//     T' = T + (1 / capacidad) * suma_vecinos( k(par) * peso * (T_vecino - T) )
// donde k sale de la conductividad de los DOS materiales (el aire entre dos rocas frena el calor, pero no lo corta),
// y peso vale 1 para los 4 vecinos en cruz y `factorDiagonal` para los 4 diagonales.
// El calor se propaga por cualquier material dentro de una región, pero no cruza el muro entre regiones hasta que
// una de las celdas del límite se abre como pasaje.
//
// Se trabaja por bloques de 32x32 (los mismos que el motor de materiales) con un esquema "de Jacobi": el bloque y
// 1 celda de borde se copian a un buffer de trabajo y las temperaturas nuevas se calculan sólo con esa copia, así el
// resultado no depende del orden de recorrido. Un bloque que se equilibra duerme; si no, se vuelve a encolar.
class SimuladorTermico {
    static LADO = 34;                           // 32 celdas + 1 de borde a cada lado
    static VECINOS = new Int8Array([0, -1, 1, 0, 0, 1, -1, 0, 1, -1, 1, 1, -1, 1, -1, -1]);

    constructor(mundoCeldas, simuladorMateriales, mundoVoronoi, config) {
        const termico = config.termico;
        this.mundo = mundoCeldas;
        this.campo = mundoCeldas.termico;
        this.materiales = simuladorMateriales;
        this.mundoVoronoi = mundoVoronoi;
        this.versionPuntos = -1;
        this.regiones = simuladorMateriales.regiones;
        this.presupuestoMs = termico.presupuestoMs;
        this.umbralActividad = termico.umbralActividad;
        this.umbralFlujo = termico.umbralActividad * 0.5;   // energía mínima que justifica despertar a un vecino (equivale a ~umbral °C en el material más liviano)
        this.brilloDesde = this.campo.brilloDesde;         // exceso sobre el ambiente, como todas las temperaturas internas
        this.intervaloRedibujadoMs = termico.intervaloRedibujadoMs;
        this.framesPorPaso = termico.framesPorPaso;
        this.frame = 0;

        // Buffers de trabajo (se crean una vez: el bucle caliente no genera basura).
        const lado = SimuladorTermico.LADO;
        this.temperaturaBloque = new Float32Array(lado * lado);
        this.materialBloque = new Uint8Array(lado * lado);
        this.regionBloque = new Uint16Array(lado * lado);
        this.energiaBloque = new Float32Array(lado * lado);
        this.celdasConCambioDeFase = new Int32Array(mundoCeldas.tamanioBloque * mundoCeldas.tamanioBloque);

        this._compilarFases(termico.fases);

        this.cambioMaterial = false;            // algún material cambió en este frame (hay que redibujar ya)
        this.brilloPendiente = false;           // hubo calor visible en movimiento (redibujar, pero sin apuro)
        this.ultimoRedibujadoMs = -Infinity;
        this.mediciones = { ms: 0, ultimoFrameMs: 0, bloques: 0, enCola: 0, cambiosDeFase: 0 };

        this.aguaColorCfg = termico.aguaColor ?? null;
        this.ultimoRedibujadoAguaMs = -Infinity;
        this.tonoAguaPendiente = false;
    }

    // Convierte la lista de reglas en tablas indexadas por material: el bucle sólo mira un número por celda.
    _compilarFases(fases) {
        const cantidad = 1 << CampoTermico.BITS_MATERIAL;
        this.umbralSobre = new Float32Array(cantidad).fill(Infinity);
        this.umbralBajo = new Float32Array(cantidad).fill(-Infinity);
        this.reglasSobre = new Array(cantidad).fill(null);
        this.reglasBajo = new Array(cantidad).fill(null);
        // Cambios de estado por CONTACTO: "bajo" cierto umbral Y tocando otro material (la lava que toca agua se solidifica aunque
        // esté bastante más caliente que lo que haría falta si estuviera sola). `umbralBajoEfectivo` es lo que mira el bucle caliente.
        this.umbralBajoContacto = new Float32Array(cantidad).fill(-Infinity);
        this.materialContacto = new Uint8Array(cantidad);
        this.reglasContacto = new Array(cantidad).fill(null);
        this.umbralBajoEfectivo = new Float32Array(cantidad).fill(-Infinity);

        // Las temperaturas del buffer son exceso sobre el ambiente: los umbrales de la config (°C) se corren igual.
        const ambiente = this.campo.ambiente;
        for (const fase of fases) {
            const regla = {
                destino: fase.destino,
                probabilidad: fase.probabilidad ?? 1,
                calorLatente: fase.calorLatente ?? 0,
                temperaturaFinal: fase.temperaturaFinal === undefined ? undefined : fase.temperaturaFinal - ambiente,
                destinoAlterno: fase.destinoAlterno,
                probabilidadAlterno: fase.probabilidadAlterno ?? 0
            };
            if (fase.contacto !== undefined) {
                this.umbralBajoContacto[fase.material] = fase.umbral - ambiente;
                this.materialContacto[fase.material] = fase.contacto;
                this.reglasContacto[fase.material] = regla;
            } else if (fase.tipo === "sobre") {
                this.umbralSobre[fase.material] = fase.umbral - ambiente;
                this.reglasSobre[fase.material] = regla;
            } else {
                this.umbralBajo[fase.material] = fase.umbral - ambiente;
                this.reglasBajo[fase.material] = regla;
            }
        }

        for (let m = 0; m < cantidad; m++) this.umbralBajoEfectivo[m] = Math.max(this.umbralBajo[m], this.umbralBajoContacto[m]);
    }

    // Cada bloque tiene su "fase" (según su id) para que no coincidan todos en el mismo frame.
    _tocaProcesar(bloqueId) {
        return (this.frame + bloqueId) % this.framesPorPaso === 0;
    }

    actualizar() {
        const t0 = performance.now();
        const campo = this.campo;
        this.frame++;
        this.cambioMaterial = false;
        this.mediciones.cambiosDeFase = 0;
        campo.sincronizarZona();        // despierta los bloques dormidos que el jugador acaba de alcanzar
        if (this.versionPuntos !== this.mundoVoronoi.version) {
            campo.sincronizarRegiones(this.mundoVoronoi.puntos);
            this.versionPuntos = this.mundoVoronoi.version;
        }

        // Sólo se procesan los bloques que ya esperaban al empezar: los que se despierten ahora van al próximo frame.
        let restantes = campo.cantidadBloquesActivos;
        let procesados = 0;
        while (restantes-- > 0) {
            const id = campo.extraerBloque();
            if (id < 0) break;
            if (campo.mascaraZona[id] === 0) {      // el jugador se alejó: el bloque se duerme con su calor pendiente
                campo.dormir(id);
                continue;
            }
            if (!this._tocaProcesar(id)) {      // todavía no es su turno: vuelve al final de la cola
                campo.activarBloque(id);
                continue;
            }
            this._procesarBloque(id);
            procesados++;
            if (performance.now() - t0 >= this.presupuestoMs) break;    // lo que no entró queda en la cola
        }

        // Un cambio de material se ve ya; el brillo y el mapa de calor cambian de a poco y alcanza con redibujar de a ratos.
        const ahora = performance.now();
        if (this.cambioMaterial) {
            this.mundo.marcarModificado();
            this.ultimoRedibujadoMs = ahora;
            this.brilloPendiente = false;
        } else if (this.brilloPendiente && ahora - this.ultimoRedibujadoMs >= this.intervaloRedibujadoMs) {
            this.mundo.marcarModificado();
            this.ultimoRedibujadoMs = ahora;
            this.brilloPendiente = false;
        } else if (this.tonoAguaPendiente && this.aguaColorCfg
            && ahora - this.ultimoRedibujadoAguaMs >= this.aguaColorCfg.intervaloRedibujadoMs) {
            this.mundo.marcarModificado();
            this.ultimoRedibujadoAguaMs = ahora;
            this.tonoAguaPendiente = false;
        }

        this.mediciones.bloques = procesados;
        this.mediciones.enCola = campo.cantidadBloquesActivos;
        this.mediciones.ultimoFrameMs = ahora - t0;
        this.mediciones.ms += (this.mediciones.ultimoFrameMs - this.mediciones.ms) * 0.1;
    }

    _procesarBloque(bloqueId) {
        const mundo = this.mundo;
        const campo = this.campo;
        const T = campo.temperatura;
        const M = mundo.estado;
        const ancho = mundo.ancho;
        const alto = mundo.alto;
        const bx = bloqueId % mundo.bloquesAncho;
        const by = (bloqueId / mundo.bloquesAncho) | 0;
        const x0 = bx << 5;
        const y0 = by << 5;
        const w = Math.min(32, ancho - x0);
        const h = Math.min(32, alto - y0);
        const LADO = SimuladorTermico.LADO;
        const T0 = this.temperaturaBloque;
        const M0 = this.materialBloque;
        const E = this.energiaBloque;
        const R0 = this.regionBloque;
        const FUERA = CampoTermico.MATERIAL_FUERA;

        // 1) Copia del bloque + 1 celda de borde (las celdas fuera del mundo son un "material" que no conduce: borde aislado).
        for (let ly = -1; ly <= h; ly++) {
            const gy = y0 + ly;
            const s = (ly + 1) * LADO;
            const filaValida = gy >= 0 && gy < alto;
            for (let lx = -1; lx <= w; lx++) {
                const gx = x0 + lx;
                if (filaValida && gx >= 0 && gx < ancho) {
                    T0[s + lx + 1] = T[gy * ancho + gx];
                    M0[s + lx + 1] = M[gy * ancho + gx];
                    let region = mundo.obtenerRegionXY(gx, gy);
                    if (region < 0) region = this.regiones.regionEn(gx, gy);
                    R0[s + lx + 1] = region + 1;
                } else {
                    T0[s + lx + 1] = 0;
                    M0[s + lx + 1] = FUERA;
                    R0[s + lx + 1] = 0;
                }
            }
        }
        E.fill(0);

        // 2) Flujo de energía entre PARES de celdas vecinas. Cada celda del bloque es dueña de 4 pares (este, sur, sureste y
        //    suroeste), así que cada par del mundo se calcula una sola vez y la energía que sale de una celda entra, igual,
        //    en la otra: el calor se conserva exactamente aunque los bloques se procesen en cualquier orden.
        //    Todos los flujos salen de la misma copia (T0): el resultado no depende del orden de recorrido dentro del bloque.
        const kCruz = campo.conductividadCruz;
        const kDiag = campo.conductividadDiagonal;
        for (let ly = 0; ly < h; ly++) {
            let s = (ly + 1) * LADO + 1;
            for (let lx = 0; lx < w; lx++, s++) {
                const tc = T0[s];
                const fila = M0[s] << 4;
                const indice = (y0 + ly) * ancho + x0 + lx;
                let q = this._puedeConducir(R0[s], R0[s + 1], indice, indice + 1)
                    ? kCruz[fila | M0[s + 1]] * (T0[s + 1] - tc)
                    : 0;
                let acumulado = q;
                E[s + 1] -= q;
                q = this._puedeConducir(R0[s], R0[s + LADO], indice, indice + ancho)
                    ? kCruz[fila | M0[s + LADO]] * (T0[s + LADO] - tc)
                    : 0;
                acumulado += q;
                E[s + LADO] -= q;
                q = this._puedeConducir(R0[s], R0[s + LADO + 1], indice, indice + ancho + 1)
                    ? kDiag[fila | M0[s + LADO + 1]] * (T0[s + LADO + 1] - tc)
                    : 0;
                acumulado += q;
                E[s + LADO + 1] -= q;
                q = this._puedeConducir(R0[s], R0[s + LADO - 1], indice, indice + ancho - 1)
                    ? kDiag[fila | M0[s + LADO - 1]] * (T0[s + LADO - 1] - tc)
                    : 0;
                acumulado += q;
                E[s + LADO - 1] -= q;
                E[s] += acumulado;
            }
        }

        // 3) Energía -> temperatura. Primero las celdas de borde de los vecinos que este bloque también modificó (sólo se suma).
        const inversaCapacidad = campo.inversaCapacidad;
        let maxCambio = 0;
        for (let ly = -1; ly <= h; ly++) {
            const gy = y0 + ly;
            if (gy < 0 || gy >= alto) continue;
            const borde = ly === -1 || ly === h;
            const s = (ly + 1) * LADO;
            for (let lx = -1; lx <= w; lx++) {
                if (!borde && lx !== -1 && lx !== w) { lx = w - 1; continue; }     // el interior se hace abajo
                const gx = x0 + lx;
                if (gx < 0 || gx >= ancho) continue;
                const si = s + lx + 1;
                let d = E[si] * inversaCapacidad[M0[si]];
                if (d === 0) continue;
                T[gy * ancho + gx] += d;
                if (d < 0) d = -d;
                if (d > maxCambio) maxCambio = d;
            }
        }

        // 4) Celdas propias: temperatura nueva, fuente geotérmica, y detección de cambios de estado.
        const recuperacion = campo.recuperacion;
        const objetivo = campo.objetivo;
        const regionesBloque = mundo.regionesPorBloque[bloqueId];     // null si todavía no se calculó ninguna región del bloque
        const materialDeRegion = campo.materialDeRegion;
        const temperaturaAireRegion = campo.temperaturaAireRegion;
        const recuperacionAireRegion = campo.recuperacionAireRegion;
        const umbralSobre = this.umbralSobre;
        const umbralBajo = this.umbralBajoEfectivo;
        const cambiosDeFase = this.celdasConCambioDeFase;
        let cantidadCambios = 0;
        let maxTemperatura = -Infinity;
        for (let ly = 0; ly < h; ly++) {
            let s = (ly + 1) * LADO + 1;
            let g = (y0 + ly) * ancho + x0;
            for (let lx = 0; lx < w; lx++, s++, g++) {
                const mc = M0[s];
                const antes = T[g];
                // E[s] ya tiene lo que mandaron TODOS los pares de esta celda (propios y de vecinas): se pasa a °C.
                let tn = antes + E[s] * inversaCapacidad[mc];
                const rec = recuperacion[mc];
                // Fuente geotérmica: sólo la lava de su región recupera calor. La lava suelta puede enfriarse y solidificarse.
                if (rec !== 0 && regionesBloque !== null && materialDeRegion[regionesBloque[(ly << 5) | lx]] === mc) {
                    tn += rec * (objetivo[mc] - tn);
                } else if (mc === MATERIALES.NADA && regionesBloque !== null) {
                    // El aire repone lentamente el clima propio de su región después de intercambiar calor.
                    const materialRegion = materialDeRegion[regionesBloque[(ly << 5) | lx]];
                    const recAire = recuperacionAireRegion[materialRegion];
                    if (recAire !== 0) tn += recAire * (temperaturaAireRegion[materialRegion] - tn);
                }
                if (tn !== antes) T[g] = tn;                         // si no cambió no se escribe (no toca memoria que sigue en ceros)
                E[s] = tn - antes;                                   // se reutiliza: cuánto cambió (para despertar vecinos)

                let cambio = tn - antes;
                if (cambio < 0) cambio = -cambio;
                if (cambio > maxCambio) maxCambio = cambio;
                if (tn > maxTemperatura) maxTemperatura = tn;
                if (tn >= umbralSobre[mc] || tn <= umbralBajo[mc]) cambiosDeFase[cantidadCambios++] = g;
            }
        }

        // 5) Cambios de estado (hervir, solidificar, fundir...). Se aplican después de difundir, con las temperaturas nuevas.
        for (let i = 0; i < cantidadCambios; i++) this._aplicarFase(cambiosDeFase[i]);

        // 6) ¿Sigue habiendo calor en movimiento? Si sí, el bloque vuelve a la cola; y si el cambio tocó un borde,
        //    se despierta a los vecinos que comparten esos pares.
        if (maxCambio > this.umbralActividad) {
            campo.activarBloque(bloqueId);
            if (maxTemperatura > this.brilloDesde || campo.mapaCalorActivo) this.brilloPendiente = true;
            if (this.aguaColorCfg && this.aguaColorCfg.factorTemperatura !== 0) this.tonoAguaPendiente = true;
            this._despertarVecinos(bx, by, w, h);
        }
    }

    _puedeConducir(regionA, regionB, indiceA, indiceB) {
        if (regionA === regionB) return true;
        const mundo = this.mundo;
        return mundo.esPasaje(indiceA) || mundo.esPasaje(indiceB);
    }

    // Despierta a los bloques vecinos si cambió una celda de su borde común (propia o de ellos que este bloque modificó).
    // Los cambios de las celdas propias quedaron en E (ver paso 4); los de las celdas ajenas ya se aplicaron y se miran en T0.
    _despertarVecinos(bx, by, w, h) {
        const E = this.energiaBloque;
        const LADO = SimuladorTermico.LADO;
        const umbral = this.umbralActividad;
        const celda = (ly, lx) => {
            const v = E[(ly + 1) * LADO + lx + 1];
            return v > umbral || -v > umbral;
        };

        let norte = false, sur = false, oeste = false, este = false;
        for (let lx = 0; lx < w; lx++) {
            if (celda(0, lx)) norte = true;
            if (celda(h - 1, lx)) sur = true;
        }
        for (let ly = 0; ly < h; ly++) {
            if (celda(ly, 0)) oeste = true;
            if (celda(ly, w - 1)) este = true;
        }
        // Las celdas ajenas que este bloque modificó (fila de abajo y columnas de los costados) ya están en `energiaBloque`
        // convertidas a energía; con que haya habido flujo hacia ellas alcanza para despertar a ese vecino.
        const flujoAbajo = this._hayFlujoEnFila(h, w);
        const flujoIzquierda = this._hayFlujoEnColumna(-1, h);
        const flujoDerecha = this._hayFlujoEnColumna(w, h);
        if (flujoAbajo) sur = true;
        if (flujoIzquierda) oeste = true;
        if (flujoDerecha) este = true;

        if (norte) this._despertarBloque(bx, by - 1);
        if (sur) this._despertarBloque(bx, by + 1);
        if (oeste) this._despertarBloque(bx - 1, by);
        if (este) this._despertarBloque(bx + 1, by);
        // Diagonales: se despiertan si cualquiera de los dos lados que las tocan está despierto (basta para no perder calor).
        if (norte || oeste) this._despertarBloque(bx - 1, by - 1);
        if (norte || este) this._despertarBloque(bx + 1, by - 1);
        if (sur || oeste) this._despertarBloque(bx - 1, by + 1);
        if (sur || este) this._despertarBloque(bx + 1, by + 1);
    }

    _hayFlujoEnFila(ly, w) {
        const E = this.energiaBloque;
        const s = (ly + 1) * SimuladorTermico.LADO;
        for (let lx = -1; lx <= w; lx++) {
            const v = E[s + lx + 1];
            if (v > this.umbralFlujo || -v > this.umbralFlujo) return true;
        }
        return false;
    }

    _hayFlujoEnColumna(lx, h) {
        const E = this.energiaBloque;
        for (let ly = 0; ly < h; ly++) {
            const v = E[(ly + 1) * SimuladorTermico.LADO + lx + 1];
            if (v > this.umbralFlujo || -v > this.umbralFlujo) return true;
        }
        return false;
    }

    _despertarBloque(bx, by) {
        const mundo = this.mundo;
        if (bx < 0 || by < 0 || bx >= mundo.bloquesAncho || by >= mundo.bloquesAlto) return;
        const id = by * mundo.bloquesAncho + bx;
        if (this.campo.bloqueConCeldas[id] === 0) return;       // todavía no existe: nada que calentar
        this.campo.activarBloque(id);
    }

    // --- Cambios de estado ---

    _aplicarFase(indice) {
        const mundo = this.mundo;
        const campo = this.campo;
        const material = mundo.estado[indice];
        const temperatura = campo.temperatura[indice];

        const y = (indice / mundo.ancho) | 0;
        const x = indice - y * mundo.ancho;
        let regla = null;
        if (temperatura >= this.umbralSobre[material]) regla = this.reglasSobre[material];
        else if (temperatura <= this.umbralBajo[material]) regla = this.reglasBajo[material];
        else if (temperatura <= this.umbralBajoContacto[material] && this._toca(x, y, this.materialContacto[material])) {
            regla = this.reglasContacto[material];
        }
        if (regla === null) return;
        if (regla.probabilidad < 1 && Math.random() >= regla.probabilidad) return;

        let destino = regla.destino;
        if (regla.destinoAlterno !== undefined && Math.random() < regla.probabilidadAlterno) destino = regla.destinoAlterno;

        if (regla.calorLatente > 0) this._absorberCalor(x, y, temperatura, regla.calorLatente);
        const temperaturaNueva = regla.temperaturaFinal === undefined
            ? temperatura
            : Math.min(temperatura, regla.temperaturaFinal);

        this.materiales.transformarCelda(x, y, destino, temperaturaNueva);
        this.cambioMaterial = true;
        this.mediciones.cambiosDeFase++;
    }

    // ¿Alguno de los 8 vecinos de (x, y) es de este material?
    _toca(x, y, material) {
        const mundo = this.mundo;
        const vecinos = SimuladorTermico.VECINOS;
        for (let d = 0; d < 16; d += 2) {
            const vx = x + vecinos[d];
            const vy = y + vecinos[d + 1];
            if (vx < 0 || vy < 0 || vx >= mundo.ancho || vy >= mundo.alto) continue;
            if (this._hayMuroEntre(x, y, vx, vy)) continue;
            if (mundo.estado[vy * mundo.ancho + vx] === material) return true;
        }
        return false;
    }

    _hayMuroEntre(xA, yA, xB, yB) {
        if (this.regiones.regionEn(xA, yA) === this.regiones.regionEn(xB, yB)) return false;
        const mundo = this.mundo;
        if (mundo.cantidadPasajes === 0) return true;
        return !(mundo.esPasaje(yA * mundo.ancho + xA) || mundo.esPasaje(yB * mundo.ancho + xB));
    }

    // El calor latente sale de los vecinos que están más calientes que la celda: hervir o fundir ENFRÍA lo que está al lado
    // (así una gota de lava no evapora un lago entero, y la lava no se come toda la piedra del mundo).
    _absorberCalor(x, y, temperaturaCelda, energia) {
        const mundo = this.mundo;
        const campo = this.campo;
        const T = campo.temperatura;
        const capacidad = campo.capacidad;
        const vecinos = SimuladorTermico.VECINOS;
        const inicio = (x + y) & 7;      // no siempre se empieza por el mismo lado
        let restante = energia;

        for (let k = 0; k < 8 && restante > 0; k++) {
            const d = ((inicio + k) & 7) * 2;
            const vx = x + vecinos[d];
            const vy = y + vecinos[d + 1];
            if (vx < 0 || vy < 0 || vx >= mundo.ancho || vy >= mundo.alto) continue;
            if (this._hayMuroEntre(x, y, vx, vy)) continue;

            const indice = vy * mundo.ancho + vx;
            const exceso = T[indice] - temperaturaCelda;
            if (exceso <= 0) continue;

            const c = capacidad[mundo.estado[indice]];
            const toma = Math.min(exceso * c * 0.5, restante);      // como mucho, la mitad del exceso de cada vecino
            T[indice] -= toma / c;
            restante -= toma;
        }
    }
}
