// Capa de temperatura del mundo: un Float32 por celda, paralela a MundoCeldas.estado (2500x2500 celdas = 25 MB).
// Los datos viven acá; el algoritmo que difunde el calor está en SimuladorTermico.
//
// El buffer guarda el EXCESO sobre la temperatura ambiente (T - ambiente), no los °C. Así un buffer en cero ya es "todo a
// temperatura ambiente": no hace falta rellenarlo al crearlo (el sistema operativo reserva la memoria recién cuando se escribe
// en ella) y sólo ocupa memoria física donde realmente hay calor o frío. La difusión sólo mira diferencias, así que no cambia;
// los umbrales y las tablas internas están corridos por el ambiente. Para leer °C desde afuera: obtener() / obtenerIndice().
//
// Qué hay en esta clase:
//   - `temperatura`: el buffer. La temperatura pertenece a la CELDA y viaja con el material cuando éste se mueve
//     (una gota de lava que cae se lleva su calor; ver intercambiar()).
//   - Tablas por material, precalculadas desde CONFIG.termico, para que el bucle caliente sólo lea arreglos tipados:
//     conductividad entre cada par de materiales, 1/capacidad, temperatura inicial y fuente geotérmica.
//   - Una cola de bloques de 32x32 "con calor en movimiento", independiente de la cola de arena/agua: un bloque
//     sólo se simula mientras algo cambie dentro (o en su borde); cuando todo se equilibra, duerme y no cuesta nada.
class CampoTermico {
    // Los ids de material entran en 4 bits: el par (a, b) se indexa como (a << 4) | b en una tabla de 256 entradas.
    static BITS_MATERIAL = 4;
    // Código de "celda fuera del mundo" en el buffer de trabajo: no conduce nada (borde aislado). Ningún material real lo usa.
    static MATERIAL_FUERA = 15;

    constructor(mundoCeldas, config) {
        const termico = config.termico;
        this.mundo = mundoCeldas;
        this.ancho = mundoCeldas.ancho;
        this.alto = mundoCeldas.alto;
        this.ambiente = termico.temperaturaAmbiente;
        this.umbralActividad = termico.umbralActividad;
        this.brilloDesde = termico.brilloDesde - this.ambiente;       // (exceso sobre el ambiente, como todo lo interno)
        this.brilloTope = termico.brilloTope - this.ambiente;
        this.mapaCalorActivo = Boolean(termico.mapaCalorInicial);
        this.maxPuntos = config.puntos.max;

        this.temperatura = new Float32Array(this.ancho * this.alto);   // ceros = temperatura ambiente

        this._construirTablas(termico);

        // Cola circular de bloques térmicamente activos. Como un bloque está a lo sumo una vez (flagsBloque), nunca se desborda.
        // flagsBloque: 0 = en reposo, 1 = en la cola, 2 = DORMIDO (hay calor por mover, pero el bloque está lejos del jugador).
        const totalBloques = mundoCeldas.bloquesAncho * mundoCeldas.bloquesAlto;
        this.capacidadCola = totalBloques;
        this.flagsBloque = new Uint8Array(totalBloques);

        // Zona alrededor del jugador donde se simula (compartida con la cola de materiales). Fuera de ella el calor no se mueve:
        // los bloques se duermen con su trabajo pendiente y se retoman cuando la zona los alcanza (sincronizarZona).
        this.zona = mundoCeldas.zona;
        this.mascaraZona = this.zona.mascara;
        this._versionZona = this.zona.version;
        this.bloquesDormidos = 0;
        this.cola = new Int32Array(totalBloques);
        this.cabezaCola = 0;
        this.cantidadCola = 0;

        // Bloques que ya tienen alguna celda inicializada (no tiene sentido despertar a los que todavía son "niebla").
        this.bloqueConCeldas = new Uint8Array(totalBloques);
        // Bloques donde se inicializaron celdas desde la última confirmación: se despiertan todos juntos al final.
        this.flagsTocado = new Uint8Array(totalBloques);
        this.bloquesTocados = [];
    }

    // --- Tablas por material ---

    _construirTablas(termico) {
        const bits = CampoTermico.BITS_MATERIAL;
        const cantidad = 1 << bits;
        const ids = Object.values(MATERIALES);
        if (ids.some(id => id >= CampoTermico.MATERIAL_FUERA)) {
            throw new Error(`CampoTermico: los ids de material deben ser menores que ${CampoTermico.MATERIAL_FUERA}.`);
        }

        const propiedades = termico.materiales;
        const base = propiedades[MATERIALES.NADA];        // lo que no figura en la config se comporta como aire
        const conductividad = new Float32Array(cantidad);
        const capacidad = new Float32Array(cantidad);
        this.temperaturaInicial = new Float32Array(cantidad);          // (exceso sobre el ambiente)
        this.recuperacion = new Float32Array(cantidad);
        this.objetivo = new Float32Array(cantidad);
        for (let id = 0; id < cantidad; id++) {
            const p = propiedades[id] ?? base;
            conductividad[id] = p.conductividad;
            capacidad[id] = p.capacidad;
            if (p.temperatura !== undefined) this.temperaturaInicial[id] = p.temperatura - this.ambiente;
            if (p.recuperacion !== undefined) {
                this.recuperacion[id] = p.recuperacion;
                this.objetivo[id] = (p.objetivo ?? p.temperatura ?? this.ambiente) - this.ambiente;
            }
        }
        conductividad[CampoTermico.MATERIAL_FUERA] = 0;
        capacidad[CampoTermico.MATERIAL_FUERA] = 1;
        this.capacidad = capacidad;
        this.inversaCapacidad = new Float32Array(cantidad);
        for (let id = 0; id < cantidad; id++) this.inversaCapacidad[id] = 1 / capacidad[id];

        // Conductividad de cada par: media armónica (dos resistencias en serie: manda la más aislante). Se limita para que la
        // suma sobre los 8 vecinos nunca supere la capacidad de la celda (si no, una celda "pasaría de largo" la temperatura
        // de sus vecinos y oscilaría): ese es el límite de estabilidad de este esquema explícito.
        const escalaPaso = termico.framesPorPaso;       // si el paso ocurre cada N frames, cada uno hace el trabajo de N
        const factorDiagonal = termico.factorDiagonal;
        const sumaPesos = 4 + 4 * factorDiagonal;
        const limite = termico.margenEstabilidad / sumaPesos;
        this.conductividadCruz = new Float32Array(cantidad * cantidad);
        this.conductividadDiagonal = new Float32Array(cantidad * cantidad);
        for (let a = 0; a < cantidad; a++) {
            for (let b = 0; b < cantidad; b++) {
                const suma = conductividad[a] + conductividad[b];
                let armonica = suma > 0 ? 2 * conductividad[a] * conductividad[b] / suma : 0;
                // Entre celdas del MISMO material puede valer otra conductividad (`conductividadConsigo`): la lava se mezcla
                // por convección, así que su calor se reparte mucho mejor dentro del charco que hacia afuera.
                if (a === b && (propiedades[a] ?? base).conductividadConsigo !== undefined) armonica = propiedades[a].conductividadConsigo;
                const k = Math.min(armonica * escalaPaso, limite * Math.min(capacidad[a], capacidad[b]));
                this.conductividadCruz[(a << bits) | b] = k;
                this.conductividadDiagonal[(a << bits) | b] = k * factorDiagonal;
            }
        }

        // Material de cada región de Voronoi, indexado por el código que MundoCeldas guarda (id de región + 1; ver sincronizarRegiones).
        // Sirve para saber si una celda de lava está en su cámara magmática (fuente de calor) o es lava suelta (sin fuente).
        this.materialDeRegion = new Uint8Array(this.maxPuntos + 3);

        // Temperatura del aire según el material de la región.
        this.temperaturaAireRegion = new Float32Array(cantidad);       // (exceso sobre el ambiente)
        this.recuperacionAireRegion = new Float32Array(cantidad);
        for (const id in termico.aireSegunRegion) {
            this.temperaturaAireRegion[id] = termico.aireSegunRegion[id] - this.ambiente;
            this.recuperacionAireRegion[id] = termico.recuperacionAireRegion ?? 0;
        }
    }

    // Se llama cuando cambian los puntos de Voronoi (editor). Los puntos no cambian durante el juego.
    sincronizarRegiones(puntos) {
        this.materialDeRegion.fill(0);
        for (let i = 0; i < puntos.length && i + 2 < this.materialDeRegion.length; i++) {
            this.materialDeRegion[i + 2] = puntos[i].materialId;
        }
    }

    // --- Lectura y escritura ---

    // Temperatura en °C de la celda (x, y).
    obtener(x, y) {
        return this.temperatura[y * this.ancho + x] + this.ambiente;
    }

    obtenerIndice(indice) {
        return this.temperatura[indice] + this.ambiente;
    }

    // Fija la temperatura de una celda en °C (el buffer guarda el exceso sobre el ambiente).
    fijarIndice(indice, grados) {
        this.temperatura[indice] = grados - this.ambiente;
    }

    // Una celda recién inicializada (inicialización perezosa): nace con la temperatura de su material, o con la del
    // aire de su región si está vacía. Los bloques tocados se despiertan en confirmarInicializacion().
    inicializarCelda(x, y, indice, material, materialRegion) {
        const exceso = material === MATERIALES.NADA && materialRegion !== undefined
            ? this.temperaturaAireRegion[materialRegion]
            : this.temperaturaInicial[material];
        // Escribir ceros sobre ceros no hace falta (y obligaría al sistema a reservar la página de memoria): sólo se escribe si hay algo.
        if (exceso !== 0 || this.temperatura[indice] !== 0) this.temperatura[indice] = exceso;

        const bloque = (y >> 5) * this.mundo.bloquesAncho + (x >> 5);
        this.bloqueConCeldas[bloque] = 1;
        if (this.flagsTocado[bloque] === 0) {
            this.flagsTocado[bloque] = 1;
            this.bloquesTocados.push(bloque);
        }
    }

    // Despierta los bloques donde se inicializó algo: puede haber quedado una celda fría al lado de una caliente.
    confirmarInicializacion() {
        const tocados = this.bloquesTocados;
        for (let i = 0; i < tocados.length; i++) {
            this.flagsTocado[tocados[i]] = 0;
            this.activarBloque(tocados[i]);
        }
        tocados.length = 0;
    }

    // Dos celdas intercambian material: intercambian también su calor (el material se lleva su temperatura).
    intercambiar(indiceA, indiceB) {
        const t = this.temperatura;
        const a = t[indiceA];
        const b = t[indiceB];
        t[indiceA] = b;
        t[indiceB] = a;
        const diferencia = a - b;
        if (diferencia > this.umbralActividad || -diferencia > this.umbralActividad) {
            this.activarIndice(indiceA);
            this.activarIndice(indiceB);
        }
    }

    establecerMapaCalor(activo) {
        activo = Boolean(activo);
        if (this.mapaCalorActivo === activo) return;
        this.mapaCalorActivo = activo;
        this.mundo.marcarModificado();      // hay que redibujar con o sin la capa de colores
    }

    // --- Cola de bloques activos ---

    activarBloque(bloqueId) {
        if (this.flagsBloque[bloqueId] !== 0) return;
        if (this.mascaraZona[bloqueId] === 0) {         // lejos del jugador: se recuerda que hay calor por mover, nada más
            this.flagsBloque[bloqueId] = 2;
            this.bloquesDormidos++;
            return;
        }
        this.flagsBloque[bloqueId] = 1;
        let escritura = this.cabezaCola + this.cantidadCola;
        if (escritura >= this.capacidadCola) escritura -= this.capacidadCola;
        this.cola[escritura] = bloqueId;
        this.cantidadCola++;
    }

    activarIndice(indice) {
        const y = (indice / this.ancho) | 0;
        const x = indice - y * this.ancho;
        this.activarBloque((y >> 5) * this.mundo.bloquesAncho + (x >> 5));
    }

    activarCelda(x, y) {
        this.activarBloque((y >> 5) * this.mundo.bloquesAncho + (x >> 5));
    }

    // Despierta el bloque de (x, y) y, si la celda está en un borde del bloque, también a los vecinos que la tocan
    // (un cambio de material en el borde modifica por dónde pasa el calor en el bloque de al lado).
    despertarVecindad(x, y) {
        const mundo = this.mundo;
        const base = (y >> 5) * mundo.bloquesAncho + (x >> 5);
        this.activarBloque(base);

        const izquierda = (x & 31) === 0 && x > 0;
        const derecha = (x & 31) === 31 && x + 1 < this.ancho;
        const arriba = (y & 31) === 0 && y > 0;
        const abajo = (y & 31) === 31 && y + 1 < this.alto;
        if (izquierda) this.activarBloque(base - 1);
        if (derecha) this.activarBloque(base + 1);
        if (arriba) {
            this.activarBloque(base - mundo.bloquesAncho);
            if (izquierda) this.activarBloque(base - mundo.bloquesAncho - 1);
            if (derecha) this.activarBloque(base - mundo.bloquesAncho + 1);
        }
        if (abajo) {
            this.activarBloque(base + mundo.bloquesAncho);
            if (izquierda) this.activarBloque(base + mundo.bloquesAncho - 1);
            if (derecha) this.activarBloque(base + mundo.bloquesAncho + 1);
        }
    }

    // Un bloque que salió de la cola y quedó fuera de la zona: se guarda dormido (no se simula ni se vuelve a encolar).
    dormir(bloqueId) {
        if (this.flagsBloque[bloqueId] !== 0) return;
        this.flagsBloque[bloqueId] = 2;
        this.bloquesDormidos++;
    }

    // Despierta los bloques dormidos que la zona acaba de alcanzar. Sólo hace algo si la zona cambió desde la última vez.
    sincronizarZona() {
        const zona = this.zona;
        if (this._versionZona === zona.version) return;
        this._versionZona = zona.version;
        if (this.bloquesDormidos === 0) return;

        for (let by = zona.by0; by <= zona.by1; by++) {
            for (let bx = zona.bx0; bx <= zona.bx1; bx++) {
                const id = by * this.mundo.bloquesAncho + bx;
                if (this.flagsBloque[id] !== 2) continue;
                this.flagsBloque[id] = 0;       // activarBloque lo encola (ahora está dentro de la zona)
                this.bloquesDormidos--;
                this.activarBloque(id);
            }
        }
    }

    // Saca el bloque que lleva más tiempo esperando (-1 si no hay).
    extraerBloque() {
        if (this.cantidadCola === 0) return -1;
        const id = this.cola[this.cabezaCola];
        this.cabezaCola++;
        if (this.cabezaCola === this.capacidadCola) this.cabezaCola = 0;
        this.cantidadCola--;
        this.flagsBloque[id] = 0;
        return id;
    }

    get cantidadBloquesActivos() {
        return this.cantidadCola;
    }

    // Se descarta todo (nuevo mundo): temperatura ambiente en todas partes y ningún bloque despierto.
    vaciar() {
        this.temperatura = new Float32Array(this.ancho * this.alto);    // nuevo buffer en ceros: devuelve la memoria que había tomado
        this.flagsBloque.fill(0);
        this.bloquesDormidos = 0;
        this.flagsTocado.fill(0);
        this.bloqueConCeldas.fill(0);
        this.bloquesTocados.length = 0;
        this.cabezaCola = 0;
        this.cantidadCola = 0;
    }
}
