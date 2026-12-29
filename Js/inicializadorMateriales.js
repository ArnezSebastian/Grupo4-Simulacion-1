// Decide qué material hay en cada celda la PRIMERA vez que se la necesita (inicialización perezosa).
// Antes vivía dentro del rasterizador; ahora lo comparten el rasterizador (zona visible) y el spawn (esquina).
//   - inicializarVista(...): camino rápido, aprovecha las regiones que el rasterizador ya calculó por píxel.
//   - inicializarZona(x0, y0, x1, y1): camino general para rectángulos pequeños.
//   - inicializarFilaMundo(y, x0, x1): inicialización optimizada por filas para preparar una zona.
class InicializadorMateriales {
    constructor(mundoCeldas, mundoVoronoi, config) {
        this.celdas = mundoCeldas;
        this.mundoVoronoi = mundoVoronoi;

        this.versionCamaraInicializada = -1;
        this.versionCeldasInicializadas = -1;

        const capacidad = config.puntos.max + 1;
        this.sx = new Float64Array(capacidad);
        this.sy = new Float64Array(capacidad);
        this.sid = new Uint16Array(capacidad);
        this.g = new Float64Array(capacidad);
        this.v = new Int32Array(capacidad);
        this.z = new Float64Array(capacidad + 1);
        this.regionesFila = new Uint16Array(mundoCeldas.ancho);
        this.versionSemillas = -1;
        this.cantidadSemillas = 0;
        this.mediciones = { inicializacionMs: 0, celdasInicializadas: 0 };
    }

    iniciarMedicionesFrame() {
        this.mediciones.inicializacionMs = 0;
        this.mediciones.celdasInicializadas = 0;
    }

    registrarTiempoInicializacion(ms) {
        this.mediciones.inicializacionMs += ms;
    }

    // vista = { ancho, alto, regiones, filasY, columnasX, colIni, colFin } (espacio de pantalla, lo arma el rasterizador).
    inicializarVista(vista, versionCamara) {
        if (this.mundoVoronoi.puntos.length === 0) return;

        const t0 = performance.now();
        const celdas = this.celdas;
        const { ancho, alto, regiones, filasY, columnasX, colIni, colFin } = vista;
        const regionesPendientes = this.mundoVoronoi.regionesPendientesInicializacion;
        const regionesAgregadas = this.mundoVoronoi.regionesAgregadasRecientemente;
        const areaNecesitaInicializacion = this.versionCamaraInicializada !== versionCamara
            || this.versionCeldasInicializadas !== celdas.versionInicializacion;
        if (!areaNecesitaInicializacion && regionesAgregadas.size === 0) {
            this.registrarTiempoInicializacion(performance.now() - t0);
            return;
        }

        const soloRegionesNuevas = regionesAgregadas.size > 0 && !areaNecesitaInicializacion;
        const regionesParaInicializar = soloRegionesNuevas ? regionesAgregadas : regionesPendientes;

        let huboCambios = false;
        let ultimaFilaMundo = NaN;
        for (let y = 0; y < alto; y++) {
            const wy = filasY[y];
            if (wy === ultimaFilaMundo) continue;
            ultimaFilaMundo = wy;
            if (wy < 0 || wy >= celdas.alto) continue;

            const base = wy * celdas.ancho;
            const off = y * ancho;
            let ultimaColumnaMundo = NaN;
            for (let x = colIni; x <= colFin; x++) {
                const wx = columnasX[x];
                if (wx === ultimaColumnaMundo) continue;
                ultimaColumnaMundo = wx;
                const indice = base + wx;
                const regionId = regiones[off + x];

                if (soloRegionesNuevas && !regionesParaInicializar.has(regionId)) continue;

                if (regionesParaInicializar.has(regionId)) {
                    if (celdas.obtenerRegionIndice(indice) === regionId) continue;

                    celdas.inicializarIndice(indice, MATERIALES.NADA);
                    celdas.marcarIndiceInicializado(indice);
                    celdas.fijarRegionIndice(indice, regionId);
                    this.mediciones.celdasInicializadas++;
                    huboCambios = true;
                    celdas._escribirIndice(indice, MATERIALES.NADA);
                    celdas.escribirInicial(wx, wy, indice, this._materialEn(regionId, wx, wy), this._materialDeRegion(regionId));
                    continue;
                }

                if (this._inicializarCeldaNueva(indice, wx, wy, regionId)) huboCambios = true;
            }
        }

        if (huboCambios) celdas.marcarModificado();
        if (celdas.termico !== null) celdas.termico.confirmarInicializacion();
        regionesAgregadas.clear();
        this.versionCamaraInicializada = versionCamara;
        this.versionCeldasInicializadas = celdas.versionInicializacion;
        this.registrarTiempoInicializacion(performance.now() - t0);
    }

    // Inicializa el rectángulo de celdas [x0, x1) x [y0, y1) (se recorta a los límites del mundo).
    // Las celdas ya inicializadas no se tocan. Devuelve cuántas celdas nuevas se inicializaron.
    inicializarZona(x0, y0, x1, y1) {
        if (this.mundoVoronoi.puntos.length === 0) return 0;

        const t0 = performance.now();
        const celdas = this.celdas;
        x0 = Math.max(0, Math.floor(x0));
        y0 = Math.max(0, Math.floor(y0));
        x1 = Math.min(celdas.ancho, Math.ceil(x1));
        y1 = Math.min(celdas.alto, Math.ceil(y1));

        let nuevas = 0;
        for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
                const indice = celdas.indiceDe(x, y);
                if (celdas.estaInicializada(indice)) continue;

                const regionId = this.mundoVoronoi.indiceMasCercano(x, y) + 1;
                if (this._inicializarCeldaNueva(indice, x, y, regionId)) nuevas++;
            }
        }

        if (nuevas > 0) celdas.marcarModificado();
        if (celdas.termico !== null) celdas.termico.confirmarInicializacion();
        this.registrarTiempoInicializacion(performance.now() - t0);
        return nuevas;
    }

    // Inicializa una fila completa sin buscar el punto más cercano por separado para cada celda.
    inicializarFilaMundo(y, x0 = 0, x1 = this.celdas.ancho) {
        const t0 = performance.now();
        this._calcularRegionesDeFila(y);

        const celdas = this.celdas;
        const regiones = this.regionesFila;
        x0 = Math.max(0, Math.floor(x0));
        x1 = Math.min(celdas.ancho, Math.ceil(x1));
        let nuevas = 0;

        for (let x = x0; x < x1; x++) {
            const indice = y * celdas.ancho + x;
            if (celdas.estaInicializada(indice)) continue;
            if (this._inicializarCeldaNueva(indice, x, y, regiones[x])) nuevas++;
        }

        if (nuevas > 0) celdas.marcarModificado();
        if (celdas.termico !== null) celdas.termico.confirmarInicializacion();
        this.registrarTiempoInicializacion(performance.now() - t0);
        return nuevas;
    }

    _calcularRegionesDeFila(y) {
        const puntos = this.mundoVoronoi.puntos;
        if (this.versionSemillas !== this.mundoVoronoi.version) {
            const orden = Array.from({ length: puntos.length }, (_, i) => i)
                .sort((a, b) => puntos[a].x - puntos[b].x);
            for (let i = 0; i < orden.length; i++) {
                const id = orden[i];
                this.sx[i] = puntos[id].x;
                this.sy[i] = puntos[id].y;
                this.sid[i] = id + 1;
            }
            this.cantidadSemillas = orden.length;
            this.versionSemillas = this.mundoVoronoi.version;
        }

        const n = this.cantidadSemillas;
        const { sx, sy, sid, g, v, z, regionesFila } = this;
        if (n === 0) {
            regionesFila.fill(0);
            return;
        }

        for (let i = 0; i < n; i++) {
            const dy = y - sy[i];
            g[i] = sx[i] * sx[i] + dy * dy;
        }

        let k = 0;
        v[0] = 0;
        z[0] = -Infinity;
        z[1] = Infinity;

        for (let q = 1; q < n; q++) {
            let s = 0;
            let descartar = false;
            while (true) {
                const p = v[k];
                const dq = 2 * (sx[q] - sx[p]);
                if (dq === 0) {
                    if (g[q] < g[p]) {
                        if (k === 0) {
                            v[0] = q;
                            descartar = true;
                            break;
                        }
                        k--;
                        continue;
                    }
                    descartar = true;
                    break;
                }

                s = (g[q] - g[p]) / dq;
                if (s <= z[k]) {
                    k--;
                    continue;
                }
                break;
            }

            if (descartar) {
                z[k + 1] = Infinity;
                continue;
            }

            k++;
            v[k] = q;
            z[k] = s;
            z[k + 1] = Infinity;
        }

        let segmento = 0;
        for (let x = 0; x < this.celdas.ancho; x++) {
            while (segmento < k && z[segmento + 1] <= x) segmento++;
            regionesFila[x] = sid[v[segmento]];
        }
    }

    _inicializarCeldaNueva(indice, x, y, regionId) {
        const celdas = this.celdas;
        if (!celdas.inicializarIndice(indice, MATERIALES.NADA)) return false;

        this.mediciones.celdasInicializadas++;
        celdas.fijarRegionIndice(indice, regionId);
        celdas.escribirInicial(x, y, indice, this._materialEn(regionId, x, y), this._materialDeRegion(regionId));
        return true;
    }

    // Material de la región (undefined si el id no corresponde a ningún punto). Define el "clima" del aire de esa región.
    _materialDeRegion(regionId) {
        const punto = this.mundoVoronoi.puntos[regionId - 1];
        return punto === undefined ? undefined : punto.materialId;
    }

    _materialEn(regionId, x, y) {
        if (regionId <= 0) {
            return MATERIALES.NADA;
        }

        const superficie = this.mundoVoronoi.alturaSuperficie(regionId, x);
        const materialRegion = this.mundoVoronoi.puntos[regionId - 1].materialId;
        if (materialRegion === MATERIALES.TIERRA) {
            const nivelSuperficie = Math.ceil(superficie);
            if (y >= nivelSuperficie - 3 && y < nivelSuperficie) {
                return MATERIALES.PASTO;
            }
        }

        if ((materialRegion === MATERIALES.PIEDRA || materialRegion === MATERIALES.ROCA)
            && y >= Math.ceil(superficie) - 2
            && y < Math.ceil(superficie)) {
            const probabilidades = this.mundoVoronoi.configMateriales.recubrimientoSuperficial
                ?? { probabilidadMusgo: 0.38, probabilidadPasto: 0.48 };
            const azar = hashSeedTexto(`${this.mundoVoronoi.seed}|${x}|${Math.ceil(superficie)}|superficie`) / 4294967296;
            if (azar < (probabilidades.probabilidadMusgo ?? 0.38)) {
                return MATERIALES.MUSGO;
            }
        }
        if (y < superficie) return MATERIALES.NADA;

        if (y === Math.ceil(superficie)) {
            return materialRegion;
        }
        return materialRegion;
    }

}
