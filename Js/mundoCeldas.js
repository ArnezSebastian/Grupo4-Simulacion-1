// Grilla lógica del mundo (falling sand): 1 byte por celda con el id del material. La humedad y vida del cristal
// son capas auxiliares independientes; no hay buffer de color a escala del mundo, se calcula sólo para lo visible.
class MundoCeldas {
    constructor(ancho, alto) {
        this.ancho = ancho;
        this.alto = alto;
        this.estado = new Uint8Array(ancho * alto);
        this.vidaCristal = new Uint8Array(ancho * alto);
        this.humedad = new Uint8Array(ancho * alto);
        // Capa de temperatura (CampoTermico): un Float32 por celda, paralela a `estado`. Se conecta con configurarTermico().
        // Reemplaza al viejo contador de "resistencia al calor" de la piedra: ahora el calor es una magnitud de todo el mundo.
        this.termico = null;
        this.inicializadas = new Uint8Array(Math.ceil(ancho * alto / 8));
        this.particulas = 0;    // celdas ocupadas (material distinto de NADA)
        this.version = 0;       // dirty flag para el rasterizador
        this.versionInicializacion = 0;

        // Bloques de 32x32: las divisiones por 32 se hacen con desplazamientos (>> 5) y máscaras (& 31).
        this.tamanioBloque = 32;
        this.desplazamientoBloque = 5;
        this.mascaraBloque = 31;
        this.bloquesAncho = Math.ceil(ancho / this.tamanioBloque);
        this.bloquesAlto = Math.ceil(alto / this.tamanioBloque);
        const totalBloques = this.bloquesAncho * this.bloquesAlto;

        // Bloques activos = cola FIFO de ids + un byte por bloque con su estado:
        //   0 = sin trabajo pendiente, 1 = en la cola, 2 = DORMIDO (tiene trabajo pendiente pero está fuera de la zona activa).
        // (Antes era un Set: cada activación costaba un hash; ahora es una lectura y una escritura.)
        this.flagsBloqueActivo = new Uint8Array(totalBloques);
        this.colaActivos = [];
        this.cabezaCola = 0;

        // Zona alrededor del jugador donde se simula (ver ZonaActiva). Un bloque fuera de ella no entra a la cola: queda dormido
        // y se despierta cuando la zona lo alcanza (sincronizarZona). Sin zona limitada (editor) todos los bloques cuentan.
        this.zona = new ZonaActiva(this.bloquesAncho, this.bloquesAlto);
        this._versionZona = this.zona.version;
        this.bloquesDormidos = 0;

        // Regiones por celda, un Uint16Array de 32x32 por bloque (null mientras el bloque no se haya visto).
        this.regionesPorBloque = new Array(totalBloques).fill(null);
        this.bloquesPorRegion = new Map();
        this.conteosRegionPorBloque = new Map();
        this.celdasPorRegion = new Map();
        this.particulasPorRegion = new Map();
        this.procesamientoFinoActivo = false;
        // Regiones "despertadas": el jugador entró o se les abrió un pasaje (ver activarMaterialesDeRegion). Lo usan los
        // efectos que sólo deben animarse en regiones activas (por ejemplo, los destellos del agua).
        this.regionesActivas = new Set();
        this.celdasActivasPorBloque = null;

        // Pasajes abiertos en los muros (1 bit por celda, ~3 MB en 2500x2500).
        this.pasajes = new Uint8Array(Math.ceil(ancho * alto / 8));
        this.cantidadPasajes = 0;
    }

    estaDentro(x, y) {
        return x >= 0 && x < this.ancho && y >= 0 && y < this.alto;
    }

    // Conecta la capa de temperatura. Se llama desde SimuladorVoronoi después de crear MundoCeldas (y antes de
    // crear el simulador de materiales, que la usa para que el material se lleve su calor al moverse).
    configurarTermico(campoTermico) {
        this.termico = campoTermico;
    }

    indiceDe(x, y) {
        return y * this.ancho + x;
    }

    // Fuera del mundo se comporta como muro (decisión provisoria, la lógica del falling sand puede cambiarla).
    obtener(x, y) {
        return this.estaDentro(x, y) ? this.estado[this.indiceDe(x, y)] : MATERIALES.MURO;
    }

    fijar(x, y, material) {
        if (!this.estaDentro(x, y)) return false;

        const i = this.indiceDe(x, y);
        this.marcarIndiceInicializado(i);
        this._escribirIndice(i, material);
        if (this.termico !== null) {
            this.termico.inicializarCelda(x, y, i, material);
            this.termico.confirmarInicializacion();
        }
        if (material === MATERIALES.ARENA || material === MATERIALES.TIERRA
            || material === MATERIALES.AGUA || material === MATERIALES.PIEDRA
            || material === MATERIALES.LAVA || material === MATERIALES.ROCA
            || material === MATERIALES.MUSGO || material === MATERIALES.PASTO
            || material === MATERIALES.VAPOR || material === MATERIALES.BURBUJA_AGUA
            || material === MATERIALES.BURBUJA_LAVA) {
            this.activarIndice(i);
        }
        this.version++;
        return true;
    }

    depositarAgua(x, y) {
        if (!this.estaDentro(x, y)) return false;
        const i = this.indiceDe(x, y);
        if (this.estado[i] !== MATERIALES.NADA) return false;

        this.marcarIndiceInicializado(i);
        this._escribirIndice(i, MATERIALES.AGUA);
        if (this.termico !== null) {
            this.termico.inicializarCelda(x, y, i, MATERIALES.AGUA);
            this.termico.confirmarInicializacion();
        }
        this.activarIndice(i);
        this.version++;
        return true;
    }

    estaInicializada(indice) {
        return (this.inicializadas[indice >> 3] & (1 << (indice & 7))) !== 0;
    }

    // Vacía una celda (picar). Despierta los bloques de ARRIBA y de los COSTADOS para que lo que quedó
    // sin apoyo (arena, agua) vuelva a simularse. Devuelve true si realmente había algo.
    excavar(x, y) {
        if (!this.estaDentro(x, y)) return false;

        const i = this.indiceDe(x, y);
        this.vidaCristal[i] = 0;
        this.marcarIndiceInicializado(i);   // que la inicialización perezosa no vuelva a llenar el hueco
        if (this.estado[i] === MATERIALES.NADA) return false;

        this._escribirIndice(i, MATERIALES.NADA);
        this.activarVecindad(x, y);
        // El hueco queda a la temperatura que tenía la celda (aire caliente si se picó algo caliente) y cambia por dónde pasa el calor.
        if (this.termico !== null) this.termico.despertarVecindad(x, y);
        this.version++;
        return true;
    }

    // Escritura del material inicial de una celda (inicialización perezosa): además del material, le da su temperatura.
    // `materialRegion` es el material de la región de Voronoi a la que pertenece (el aire de una región de lava nace caliente).
    escribirInicial(x, y, indice, material, materialRegion) {
        if (material !== MATERIALES.NADA) this._escribirIndice(indice, material);
        if (this.termico !== null) this.termico.inicializarCelda(x, y, indice, material, materialRegion);
    }

    marcarIndiceInicializado(indice) {
        const byte = indice >> 3;
        const mascara = 1 << (indice & 7);
        this.inicializadas[byte] |= mascara;
    }

    fijarRegionIndice(indice, regionId) {
        const y = (indice / this.ancho) | 0;
        const x = indice - y * this.ancho;
        const bloqueId = (y >> 5) * this.bloquesAncho + (x >> 5);
        let regiones = this.regionesPorBloque[bloqueId];
        if (regiones === null) {
            regiones = new Uint16Array(this.tamanioBloque * this.tamanioBloque);
            this.regionesPorBloque[bloqueId] = regiones;
        }

        const indiceLocal = ((y & 31) << 5) | (x & 31);
        const anteriorCodificada = regiones[indiceLocal];
        const nuevaCodificada = regionId + 1;
        if (anteriorCodificada === nuevaCodificada) return;

        if (anteriorCodificada !== 0) {
            const anteriorRegion = anteriorCodificada - 1;
            this._actualizarConteoRegionEnBloque(bloqueId, anteriorRegion, -1);
            this._incrementarConteo(this.celdasPorRegion, anteriorRegion, -1);
            if (this.estado[indice] !== MATERIALES.NADA) {
                this._incrementarConteo(this.particulasPorRegion, anteriorRegion, -1);
            }
        }

        regiones[indiceLocal] = regionId + 1;
        this._actualizarConteoRegionEnBloque(bloqueId, regionId, 1);
        this._incrementarConteo(this.celdasPorRegion, regionId, 1);
        if (this.estado[indice] !== MATERIALES.NADA) {
            this._incrementarConteo(this.particulasPorRegion, regionId, 1);
        }
    }

    // Pasajes: tramos de muro entre regiones que el jugador abrió picando (1 bit por celda).
    // Dos celdas vecinas de regiones distintas sólo se comunican si alguna de las dos es un pasaje.
    esPasaje(indice) {
        return (this.pasajes[indice >> 3] & (1 << (indice & 7))) !== 0;
    }

    abrirPasaje(x, y) {
        if (!this.estaDentro(x, y)) return false;

        const indice = this.indiceDe(x, y);
        const mascara = 1 << (indice & 7);
        if (this.pasajes[indice >> 3] & mascara) return false;

        this.pasajes[indice >> 3] |= mascara;
        this.cantidadPasajes++;
        this.activarVecindad(x, y);     // la arena y el agua de los dos lados pueden empezar a fluir
        if (this.termico !== null) this.termico.despertarVecindad(x, y);
        this.marcarModificado();        // ese tramo de muro deja de dibujarse
        return true;
    }

    reasignarRegion(x, y, regionId) {
        if (!this.estaDentro(x, y) || this.obtenerRegionXY(x, y) === regionId) return false;

        const indice = this.indiceDe(x, y);
        this.fijarRegionIndice(indice, regionId);
        this.activarVecindad(x, y);
        if (this.termico !== null) this.termico.despertarVecindad(x, y);
        this.marcarModificado();
        return true;
    }

    _actualizarConteoRegionEnBloque(bloqueId, regionId, cambio) {
        let conteos = this.conteosRegionPorBloque.get(bloqueId);
        if (!conteos) {
            conteos = new Map();
            this.conteosRegionPorBloque.set(bloqueId, conteos);
        }

        const nuevo = (conteos.get(regionId) || 0) + cambio;
        if (nuevo > 0) {
            conteos.set(regionId, nuevo);
            let bloques = this.bloquesPorRegion.get(regionId);
            if (!bloques) {
                bloques = new Set();
                this.bloquesPorRegion.set(regionId, bloques);
            }
            bloques.add(bloqueId);
            return;
        }

        conteos.delete(regionId);
        const bloques = this.bloquesPorRegion.get(regionId);
        if (bloques) {
            bloques.delete(bloqueId);
            if (bloques.size === 0) this.bloquesPorRegion.delete(regionId);
        }
        if (conteos.size === 0) this.conteosRegionPorBloque.delete(bloqueId);
    }

    _incrementarConteo(conteos, regionId, cambio) {
        const nuevo = (conteos.get(regionId) || 0) + cambio;
        if (nuevo > 0) conteos.set(regionId, nuevo);
        else conteos.delete(regionId);
    }

    obtenerRegionIndice(indice) {
        const y = (indice / this.ancho) | 0;
        return this.obtenerRegionXY(indice - y * this.ancho, y);
    }

    // Región guardada de la celda (x, y), o -1 si todavía no se calculó. Sin divisiones ni Map.
    obtenerRegionXY(x, y) {
        const regiones = this.regionesPorBloque[(y >> 5) * this.bloquesAncho + (x >> 5)];
        if (regiones === null) return -1;

        const codificado = regiones[((y & 31) << 5) | (x & 31)];
        return codificado === 0 ? -1 : codificado - 1;
    }

    inicializarIndice(indice, material) {
        const byte = indice >> 3;
        const mascara = 1 << (indice & 7);
        if (this.inicializadas[byte] & mascara) return false;

        this.marcarIndiceInicializado(indice);
        this._escribirIndice(indice, material);
        if (material === MATERIALES.ARENA || material === MATERIALES.TIERRA
            || material === MATERIALES.AGUA || material === MATERIALES.PIEDRA
            || material === MATERIALES.LAVA || material === MATERIALES.ROCA
            || material === MATERIALES.MUSGO || material === MATERIALES.PASTO
            || material === MATERIALES.VAPOR || material === MATERIALES.BURBUJA_AGUA
            || material === MATERIALES.BURBUJA_LAVA) {
            this.activarIndice(indice);
        }
        return true;
    }

    _escribirIndice(indice, material) {
        const anterior = this.estado[indice];
        if (anterior === material) return false;

        if (anterior === MATERIALES.NADA) this.particulas++;
        else if (material === MATERIALES.NADA) this.particulas--;

        const regionId = this.obtenerRegionIndice(indice);
        if (regionId >= 0) {
            if (anterior === MATERIALES.NADA && material !== MATERIALES.NADA) {
                this._incrementarConteo(this.particulasPorRegion, regionId, 1);
            } else if (anterior !== MATERIALES.NADA && material === MATERIALES.NADA) {
                this._incrementarConteo(this.particulasPorRegion, regionId, -1);
            }
        }

        this.estado[indice] = material;
        if (material === MATERIALES.CRISTAL) this.vidaCristal[indice] = 2;
        else this.vidaCristal[indice] = 0;
        this.humedad[indice] = 0;
        return true;
    }

    golpearCristal(x, y) {
        if (!this.estaDentro(x, y)) return 0;

        const indice = this.indiceDe(x, y);
        if (this.estado[indice] !== MATERIALES.CRISTAL) return 0;

        let vida = this.vidaCristal[indice];
        if (vida === 0) vida = 2;

        if (vida > 1) {
            this.vidaCristal[indice] = 1;
            this.marcarModificado();
            return 1;
        }

        this.vidaCristal[indice] = 0;
        this.excavar(x, y);
        return 2;
    }

    activarBloque(bloqueId) {
        if (this.flagsBloqueActivo[bloqueId] !== 0) return;
        if (this.zona.mascara[bloqueId] === 0) {        // lejos del jugador: se recuerda que hay trabajo, pero no se simula
            this.flagsBloqueActivo[bloqueId] = 2;
            this.bloquesDormidos++;
            return;
        }
        this.flagsBloqueActivo[bloqueId] = 1;
        this.colaActivos.push(bloqueId);
    }

    // Despierta los bloques dormidos que la zona acaba de alcanzar (el jugador se acercó, entró en la región o cambió el zoom).
    // Hay que llamarlo antes de extraer lotes; sólo hace algo cuando la zona cambió desde la última vez.
    sincronizarZona() {
        const zona = this.zona;
        if (this._versionZona === zona.version) return;
        this._versionZona = zona.version;
        if (this.bloquesDormidos === 0) return;

        for (let by = zona.by0; by <= zona.by1; by++) {
            for (let bx = zona.bx0; bx <= zona.bx1; bx++) {
                const id = by * this.bloquesAncho + bx;
                if (this.flagsBloqueActivo[id] !== 2) continue;
                this.flagsBloqueActivo[id] = 1;
                this.colaActivos.push(id);
                this.bloquesDormidos--;
            }
        }
    }

    activarIndice(indice) {
        const y = (indice / this.ancho) | 0;
        const x = indice - y * this.ancho;
        const bloqueId = (y >> 5) * this.bloquesAncho + (x >> 5);
        if (this.procesamientoFinoActivo) this._marcarCeldaActiva(x, y, bloqueId);
        this.activarBloque(bloqueId);
    }

    // Despierta una región: sus materiales sueltos pasan a simularse y se la registra en regionesActivas.
    // Se llama cuando el jugador entra en la región y cuando se le abre un pasaje en el muro.
    activarMaterialesDeRegion(regionId) {
        this.regionesActivas.add(regionId);
        const bloques = this.bloquesPorRegion.get(regionId);
        if (!bloques) return 0;

        const regionCodificada = regionId + 1;
        let activados = 0;
        for (const bloqueId of bloques) {
            const regiones = this.regionesPorBloque[bloqueId];
            const x0 = (bloqueId % this.bloquesAncho) * this.tamanioBloque;
            const y0 = Math.floor(bloqueId / this.bloquesAncho) * this.tamanioBloque;
            const ancho = Math.min(this.tamanioBloque, this.ancho - x0);
            const alto = Math.min(this.tamanioBloque, this.alto - y0);

            for (let yLocal = 0; yLocal < alto; yLocal++) {
                for (let xLocal = 0; xLocal < ancho; xLocal++) {
                    const indiceLocal = (yLocal << 5) | xLocal;
                    if (regiones[indiceLocal] !== regionCodificada) continue;

                    const indice = (y0 + yLocal) * this.ancho + x0 + xLocal;
                    const material = this.estado[indice];
                    if (material !== MATERIALES.ARENA && material !== MATERIALES.PIEDRA
                        && material !== MATERIALES.AGUA && material !== MATERIALES.TIERRA
                        && material !== MATERIALES.LAVA && material !== MATERIALES.ROCA
                        && material !== MATERIALES.VAPOR
                        && material !== MATERIALES.BURBUJA_AGUA
                        && material !== MATERIALES.BURBUJA_LAVA) continue;

                    this.activarIndice(indice);
                    activados++;
                }
            }
        }

        return activados;
    }

    // Despierta los bloques que contienen a (x, y) y a sus vecinos de ARRIBA y de los COSTADOS (8 celdas
    // alrededor menos las de abajo). Sólo los bordes del bloque pueden tocar otros bloques, así que no hace
    // falta mirar las 6 celdas: alcanza con ver si (x, y) está en el borde. (x, y) debe estar dentro del mundo.
    activarVecindad(x, y) {
        if (this.procesamientoFinoActivo) {
            for (let fila = Math.max(0, y - 3); fila <= y; fila++) {
                this._marcarRangoActivo(x - 8, x + 8, fila);
            }
            return;
        }

        const base = (y >> 5) * this.bloquesAncho + (x >> 5);
        const izquierda = (x & 31) === 0 && x > 0;
        const derecha = (x & 31) === 31 && x + 1 < this.ancho;
        const arriba = (y & 31) === 0 && y > 0;

        // Mismo orden que recorrer las celdas (fila de arriba y después la propia, de izquierda a derecha):
        // el orden de la cola determina el orden de simulación, así que se mantiene el comportamiento anterior.
        const filaSuperior = arriba ? base - this.bloquesAncho : base;
        if (izquierda) this.activarBloque(filaSuperior - 1);
        this.activarBloque(filaSuperior);
        if (derecha) this.activarBloque(filaSuperior + 1);

        if (arriba) {
            if (izquierda) this.activarBloque(base - 1);
            this.activarBloque(base);
            if (derecha) this.activarBloque(base + 1);
        }
    }

    configurarProcesamientoPorDirtyChunks(activado) {
        activado = Boolean(activado);
        if (this.procesamientoFinoActivo === activado) return;
        this.procesamientoFinoActivo = activado;

        if (!activado) {
            this.celdasActivasPorBloque = null;
            return;
        }

        this.celdasActivasPorBloque = new Array(this.flagsBloqueActivo.length).fill(null);
        for (let i = this.cabezaCola; i < this.colaActivos.length; i++) {
            this._marcarBloqueConCeldasActivas(this.colaActivos[i]);
        }
        // Los bloques dormidos (lejos del jugador) también tienen trabajo pendiente: sus celdas se marcan igual.
        if (this.bloquesDormidos > 0) {
            for (let id = 0; id < this.flagsBloqueActivo.length; id++) {
                if (this.flagsBloqueActivo[id] === 2) this._marcarBloqueConCeldasActivas(id);
            }
        }
    }

    extraerCeldasActivasPorFila(bloqueId, fila) {
        const filas = this.celdasActivasPorBloque && this.celdasActivasPorBloque[bloqueId];
        if (!filas) return 0;
        const activas = filas[fila] >>> 0;
        filas[fila] = 0;
        return activas;
    }

    _marcarCeldaActiva(x, y, bloqueId) {
        let filas = this.celdasActivasPorBloque[bloqueId];
        if (!filas) {
            filas = new Uint32Array(this.tamanioBloque);
            this.celdasActivasPorBloque[bloqueId] = filas;
        }
        filas[y & 31] |= 1 << (x & 31);
    }

    _marcarRangoActivo(x0, x1, y) {
        if (y < 0 || y >= this.alto || x1 < 0 || x0 >= this.ancho) return;
        x0 = Math.max(0, x0);
        x1 = Math.min(this.ancho - 1, x1);

        const filaLocal = y & 31;
        const bloqueY = y >> 5;
        for (let bloqueX = x0 >> 5; bloqueX <= x1 >> 5; bloqueX++) {
            const inicio = Math.max(x0, bloqueX * this.tamanioBloque) - bloqueX * this.tamanioBloque;
            const fin = Math.min(x1, (bloqueX + 1) * this.tamanioBloque - 1)
                - bloqueX * this.tamanioBloque;
            const anchoRango = fin - inicio + 1;
            const mascara = anchoRango === 32
                ? 0xFFFFFFFF
                : ((1 << anchoRango) - 1) << inicio;
            const bloqueId = bloqueY * this.bloquesAncho + bloqueX;
            let filas = this.celdasActivasPorBloque[bloqueId];
            if (!filas) {
                filas = new Uint32Array(this.tamanioBloque);
                this.celdasActivasPorBloque[bloqueId] = filas;
            }
            filas[filaLocal] |= mascara;
            this.activarBloque(bloqueId);
        }
    }

    _marcarBloqueConCeldasActivas(bloqueId) {
        const mundoX = (bloqueId % this.bloquesAncho) * this.tamanioBloque;
        const mundoY = Math.floor(bloqueId / this.bloquesAncho) * this.tamanioBloque;
        const ancho = Math.min(this.tamanioBloque, this.ancho - mundoX);
        const alto = Math.min(this.tamanioBloque, this.alto - mundoY);
        let filas = this.celdasActivasPorBloque[bloqueId];

        for (let y = 0; y < alto; y++) {
            for (let x = 0; x < ancho; x++) {
                const material = this.estado[(mundoY + y) * this.ancho + mundoX + x];
                if (material === MATERIALES.NADA || material === MATERIALES.MURO
                    || material === MATERIALES.CRISTAL) continue;
                if (!filas) {
                    filas = new Uint32Array(this.tamanioBloque);
                    this.celdasActivasPorBloque[bloqueId] = filas;
                }
                filas[y] |= 1 << x;
            }
        }
    }

    get cantidadBloquesActivos() {
        return this.colaActivos.length - this.cabezaCola;
    }

    contarBloquesActivosEnRectangulo(x0, y0, x1, y1) {
        const bx0 = Math.max(0, Math.floor(x0 / this.tamanioBloque));
        const by0 = Math.max(0, Math.floor(y0 / this.tamanioBloque));
        const bx1 = Math.min(this.bloquesAncho, Math.ceil(x1 / this.tamanioBloque));
        const by1 = Math.min(this.bloquesAlto, Math.ceil(y1 / this.tamanioBloque));
        let activos = 0;

        for (let by = by0; by < by1; by++) {
            for (let bx = bx0; bx < bx1; bx++) {
                if (this.flagsBloqueActivo[by * this.bloquesAncho + bx] === 1) activos++;
            }
        }
        return activos;
    }

    // Saca de la cola hasta `maxBloques` bloques (en orden de llegada) y los deja en `lote`; devuelve cuántos.
    // Los flags se limpian ya: un bloque del lote que se vuelva a activar mientras se procesa queda en la cola
    // para el frame siguiente (no se pierde la activación).
    extraerLote(maxBloques, lote) {
        let n = 0;
        while (n < maxBloques && this.cabezaCola < this.colaActivos.length) {
            const id = this.colaActivos[this.cabezaCola++];
            if (this.zona.mascara[id] === 0) {          // el jugador se alejó mientras esperaba: se duerme sin procesarlo
                this.flagsBloqueActivo[id] = 2;
                this.bloquesDormidos++;
                continue;
            }
            this.flagsBloqueActivo[id] = 0;
            lote[n++] = id;
        }

        if (this.cabezaCola >= this.colaActivos.length) {
            this.colaActivos.length = 0;
            this.cabezaCola = 0;
        } else if (this.cabezaCola > 4096 && this.cabezaCola * 2 > this.colaActivos.length) {
            // Cada tanto se descarta lo ya consumido para que el arreglo no crezca sin fin.
            this.colaActivos.splice(0, this.cabezaCola);
            this.cabezaCola = 0;
        }
        return n;
    }

    extraerLoteEnRectangulo(maxBloques, lote, x0, y0, x1, y1) {
        const bx0 = Math.max(0, Math.floor(x0 / this.tamanioBloque));
        const by0 = Math.max(0, Math.floor(y0 / this.tamanioBloque));
        const bx1 = Math.min(this.bloquesAncho, Math.ceil(x1 / this.tamanioBloque));
        const by1 = Math.min(this.bloquesAlto, Math.ceil(y1 / this.tamanioBloque));
        const cola = this.colaActivos;
        const inicio = this.cabezaCola;
        const fin = cola.length;
        let escritura = inicio;
        let cantidad = 0;

        for (let lectura = inicio; lectura < fin; lectura++) {
            const id = cola[lectura];
            const bx = id % this.bloquesAncho;
            const by = Math.floor(id / this.bloquesAncho);
            const dentro = bx >= bx0 && bx < bx1 && by >= by0 && by < by1;

            if (dentro && cantidad < maxBloques) {
                this.flagsBloqueActivo[id] = 0;
                lote[cantidad++] = id;
            } else {
                cola[escritura++] = id;
            }
        }

        const pendientes = escritura - inicio;
        cola.copyWithin(0, inicio, escritura);
        cola.length = pendientes;
        this.cabezaCola = 0;
        return cantidad;
    }

    // Devuelve al FRENTE de la cola los bloques lote[desde..hasta) que no se llegaron a procesar (presupuesto agotado).
    devolverAlFrente(lote, desde, hasta) {
        const pendientes = [];
        for (let i = desde; i < hasta; i++) {
            const id = lote[i];
            if (this.flagsBloqueActivo[id] !== 0) continue;     // ya se volvió a activar: está en la cola
            this.flagsBloqueActivo[id] = 1;
            pendientes.push(id);
        }
        if (pendientes.length > 0) this.colaActivos.splice(this.cabezaCola, 0, ...pendientes);
    }

    // Las regiones guardadas dejaron de ser confiables (los puntos de Voronoi se movieron): se descartan y se
    // recalculan a demanda con el punto más cercano. Se despiertan todos los bloques conocidos: con los bordes
    // nuevos puede haber arena que ahora sí puede moverse o calor que ahora sí puede pasar.
    invalidarRegiones() {
        for (let id = 0; id < this.regionesPorBloque.length; id++) {
            if (this.regionesPorBloque[id] === null) continue;
            this.regionesPorBloque[id] = null;
            this.activarBloque(id);
            if (this.termico !== null) this.termico.activarBloque(id);
            if (this.procesamientoFinoActivo) this._marcarBloqueConCeldasActivas(id);
        }
        this.conteosRegionPorBloque.clear();
        this.bloquesPorRegion.clear();
        this.celdasPorRegion.clear();
        this.particulasPorRegion.clear();
        this.version++;
    }

    // Si la lógica de simulación escribe directo en this.estado (más rápido), debe llamar a esto
    // al terminar el paso para que se vuelva a dibujar.
    marcarModificado() {
        this.version++;
    }

    vaciar() {
        this.estado.fill(MATERIALES.NADA);
        this.vidaCristal.fill(0);
        this.humedad.fill(0);
        if (this.termico !== null) this.termico.vaciar();
        this.inicializadas.fill(0);
        this.flagsBloqueActivo.fill(0);
        this.bloquesDormidos = 0;
        this.colaActivos.length = 0;
        this.cabezaCola = 0;
        if (this.celdasActivasPorBloque) this.celdasActivasPorBloque.fill(null);
        this.regionesPorBloque.fill(null);
        this.bloquesPorRegion.clear();
        this.conteosRegionPorBloque.clear();
        this.celdasPorRegion.clear();
        this.particulasPorRegion.clear();
        this.particulas = 0;
        this.pasajes.fill(0);
        this.cantidadPasajes = 0;
        this.regionesActivas.clear();
        this.versionInicializacion++;
        this.version++;
    }
}
