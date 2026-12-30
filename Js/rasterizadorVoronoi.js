// Convierte (cámara + puntos + celdas) en los píxeles del canvas. Trabaja SIEMPRE en espacio de pantalla:
// el costo depende del tamaño del canvas, no del tamaño del mundo (5000x5000 cuesta lo mismo que 300x300).
//
// Idea clave para el Voronoi: en una fila fija, la distancia al cuadrado de cada semilla es una parábola
// (x - px)^2 + dy^2. La semilla más cercana en cada x es la parábola más baja ("envolvente inferior").
// Se arma la envolvente una vez por fila (O(N)) y luego se recorren los píxeles (O(ancho)).
// Costo por frame: alto * (N + ancho)   en vez de   ancho * alto * N   de la versión por fuerza bruta.
class RasterizadorVoronoi {
    constructor(camara, mundoVoronoi, mundoCeldas, config, inicializador) {
        this.inicializador = inicializador;     // InicializadorMateriales: decide qué hay en las celdas recién vistas
        this.camara = camara;
        this.mundoVoronoi = mundoVoronoi;
        this.mundoCeldas = mundoCeldas;
        this.config = config;

        // Memoria de trabajo reutilizable (sin crear arrays en cada frame):
        const cap = config.puntos.max + 2;
        this.capacidad = cap;
        this.sx = new Float64Array(cap);        // semillas ordenadas por x
        this.sy = new Float64Array(cap);
        this.sid = new Uint16Array(cap);
        this.centroFondoX = new Float64Array(cap + 1);
        this.centroFondoY = new Float64Array(cap + 1);
        this.escalaFondoPorRegion = new Float64Array(cap + 1);
        this.versionMapasFondoCamara = -1;
        this.versionMapasFondoSemillas = -1;
        this.g = new Float64Array(cap);         // x^2 + dy^2 de cada semilla en la fila actual
        this.v = new Int32Array(cap);           // semillas que forman la envolvente
        this.z = new Float64Array(cap + 1);     // x donde empieza cada tramo de la envolvente
        this.paleta32 = new Uint32Array(cap + 1);
        this.materialPorRegion = new Uint8Array(cap + 1);
        this.cantSemillas = 0;
        this.idFuera = 1;
        this.versionSemillas = -1;

        this.colorMuro32 = this._colorPackeado(config.muro.color);
        this.colorSemilla32 = this._colorPackeado(config.colores.semilla);
        this.coloresMaterial32 = new Uint32Array(256).fill(empaquetarColorRGBA(255, 0, 255)); // magenta = material sin color
        this.variantesMaterial32 = new Array(256);
        for (const id in COLORES_MATERIAL) {
            const color = COLORES_MATERIAL[id];
            this.coloresMaterial32[id] = this._colorPackeado(color);
            this.variantesMaterial32[id] = Uint32Array.from([-6, -3, 0, 3, 6], variacion =>
                this._colorPackeado(color.map(componente => limitarValor(componente + variacion, 0, 255))));
        }
        this.regionesIluminadas = new Uint8Array(cap);
        this.iluminacionActiva = Boolean(config.iluminacion?.activa);
        const factorConfigurado = Number(config.iluminacion?.factorOscuridad);
        this.factorOscuridad = Number.isFinite(factorConfigurado)
            ? Math.max(0, Math.min(1, factorConfigurado))
            : 0.38;
        this.versionIluminacion = 0;
        this._crearTablasDeCalor(config);
        this.tamanioFondo = 128;
        this.fondosPixelArt32 = this._crearFondosPixelArt();

        this.mediciones = { voronoiMs: 0, composicionMs: 0 };
        this.ultimas = { camara: -1, puntos: -1, celdas: -1, grosor: -1, iluminacion: -1 };

        this.redimensionar(camara.vistaAncho, camara.vistaAlto);
        this.profAguaCol = new Int32Array(this.config.mundo.ancho);
    }

    // Reserva la memoria que depende del tamaño de la pantalla. Se llama al crearse y cada vez que la ventana
    // cambia de tamaño (no en cada frame). Después del cambio, el próximo dibujar() rehace la imagen entera.
    redimensionar(ancho, alto) {
        this.ancho = ancho;
        this.alto = alto;

        // Buffer RGBA que se sube a la textura, con una vista de 32 bits (un píxel = una escritura).
        this.bufferPixeles = new Uint8ClampedArray(ancho * alto * 4);
        this.pixeles32 = new Uint32Array(this.bufferPixeles.buffer);

        // Id de región de cada píxel de PANTALLA (0 = vacío, 1..N = punto, N+1 = fuera del mundo).
        this.regiones = new Uint16Array(ancho * alto);

        // Celda del mundo que corresponde a cada columna / fila de pantalla.
        this.columnasX = new Int32Array(ancho);
        this.filasY = new Int32Array(alto);
        this.colIni = 0;    // primera y última columna que caen dentro del mundo
        this.colFin = -1;

        // Coordenada dentro del fondo pixel-art de cada región, por columna y por fila de pantalla.
        this.coordenadasFondoX = new Uint8Array((this.capacidad + 1) * ancho);
        this.coordenadasFondoY = new Uint8Array((this.capacidad + 1) * alto);
        this.versionMapasFondoCamara = -1;
        this.ultimas.camara = -1;

        // Descripción del espacio de pantalla que se le pasa al inicializador (se reutiliza: sin objetos nuevos por frame).
        this.vista = {
            ancho, alto, regiones: this.regiones,
            filasY: this.filasY, columnasX: this.columnasX, colIni: 0, colFin: -1
        };

        if (!this.profAguaCol || this.profAguaCol.length !== this.mundoCeldas.ancho) {
            this.profAguaCol = new Int32Array(this.mundoCeldas.ancho);
        }
    }

    // Dirty flag: sólo se redibuja si cambió algo que afecte a la imagen.
    estaDesactualizado(grosorMuro) {
        return this.ultimas.camara !== this.camara.version
            || this.ultimas.puntos !== this.mundoVoronoi.version
            || this.ultimas.celdas !== this.mundoCeldas.version
            || this.ultimas.grosor !== grosorMuro
            || this.ultimas.iluminacion !== this.versionIluminacion;
    }

    reiniciarIluminacion() {
        this.regionesIluminadas.fill(0);
        this.iluminacionActiva = Boolean(this.config.iluminacion?.activa);
        this.versionIluminacion++;
    }

    desactivarIluminacion() {
        if (!this.iluminacionActiva) return;
        this.iluminacionActiva = false;
        this.versionIluminacion++;
    }

    activarIluminacion() {
        if (this.iluminacionActiva) return;
        this.iluminacionActiva = Boolean(this.config.iluminacion?.activa);
        this.versionIluminacion++;
    }

    iluminarRegion(regionId) {
        if (!this.iluminacionActiva || regionId <= 0 || regionId >= this.regionesIluminadas.length) return;
        if (this.regionesIluminadas[regionId] !== 0) return;
        this.regionesIluminadas[regionId] = 1;
        this.versionIluminacion++;
    }

    dibujar(grosorMuro) {
        const t0 = performance.now();

        this._prepararSemillas();
        this._prepararEjesDeVista();
        this._prepararMapasFondo();
        this._calcularRegiones();
        const tRegiones = performance.now();
        this.vista.colIni = this.colIni;
        this.vista.colFin = this.colFin;
        this.inicializador.inicializarVista(this.vista, this.camara.version);

        const t1 = performance.now();

        this._pintarRegiones();
        this._pintarParticulas();
        if (this.mundoCeldas.termico !== null && this.mundoCeldas.termico.mapaCalorActivo) this._pintarMapaCalor();
        this._pintarMuros(grosorMuro);
        this._pintarSemillas();
        this._aplicarIluminacion();

        const t2 = performance.now();

        this.mediciones.voronoiMs = tRegiones - t0;
        this.mediciones.composicionMs = t2 - t1;    // costo de pintar colores, partículas, muros y semillas

        this.ultimas.camara = this.camara.version;
        this.ultimas.puntos = this.mundoVoronoi.version;
        this.ultimas.celdas = this.mundoCeldas.version;
        this.ultimas.grosor = grosorMuro;
        this.ultimas.iluminacion = this.versionIluminacion;
    }

    // --- Preparación ---

    // Ordena las semillas por x y arma la paleta. Sólo se rehace si cambiaron los puntos.
    _prepararSemillas() {
        const puntos = this.mundoVoronoi.puntos;
        if (this.versionSemillas === this.mundoVoronoi.version) return;

        const n = Math.min(puntos.length, this.capacidad - 2);
        const orden = Array.from({ length: n }, (_, i) => i).sort((a, b) => puntos[a].x - puntos[b].x);

        this.paleta32[0] = this._colorPackeado(this.config.colores.vacio);
        this.materialPorRegion.fill(MATERIALES.NADA);
        for (let k = 0; k < n; k++) {
            const indicePunto = orden[k];
            const p = puntos[indicePunto];
            this.sx[k] = p.x;
            this.sy[k] = p.y;
            const regionId = indicePunto + 1;
            this.sid[k] = regionId;     // el id es el índice original + 1 (0 queda para "vacío")
            this.materialPorRegion[regionId] = p.materialId;
            this.centroFondoX[regionId] = p.x;
            this.centroFondoY[regionId] = p.y;

            let distanciaVecinoMinima = Infinity;
            for (let j = 0; j < puntos.length; j++) {
                if (j === indicePunto) continue;
                const dx = p.x - puntos[j].x;
                const dy = p.y - puntos[j].y;
                distanciaVecinoMinima = Math.min(distanciaVecinoMinima, Math.hypot(dx, dy));
            }
            const tamanioRegion = Number.isFinite(distanciaVecinoMinima)
                ? Math.max(1, distanciaVecinoMinima * 1.35)
                : Math.max(this.mundoCeldas.ancho, this.mundoCeldas.alto);
            this.escalaFondoPorRegion[regionId] = this.tamanioFondo / tamanioRegion;
        }
        for (let i = 0; i < n; i++) {
            const c = puntos[i].color;
            this.paleta32[i + 1] = empaquetarColorRGBA(c[0], c[1], c[2]);
        }

        this.cantSemillas = n;
        this.idFuera = n + 1;
        this.paleta32[this.idFuera] = this._colorPackeado(this.config.colores.fueraDelMundo);
        this.versionSemillas = this.mundoVoronoi.version;
    }

    // Calcula qué celda del mundo cae en cada columna y fila de pantalla (se usa el centro del píxel).
    _prepararEjesDeVista() {
        const inv = 1 / this.camara.zoom;
        const ox = this.camara.origenX;
        const oy = this.camara.origenY;
        const mundoAncho = this.mundoCeldas.ancho;

        this.colIni = this.ancho;
        this.colFin = -1;
        for (let x = 0; x < this.ancho; x++) {
            const wx = Math.floor(ox + (x + 0.5) * inv);
            this.columnasX[x] = wx;
            if (wx >= 0 && wx < mundoAncho) {
                if (x < this.colIni) this.colIni = x;
                this.colFin = x;
            }
        }

        for (let y = 0; y < this.alto; y++) {
            this.filasY[y] = Math.floor(oy + (y + 0.5) * inv);
        }
    }

    _prepararMapasFondo() {
        if (this.versionMapasFondoCamara === this.camara.version
            && this.versionMapasFondoSemillas === this.versionSemillas) return;

        const lado = this.tamanioFondo;
        for (let regionId = 1; regionId <= this.cantSemillas; regionId++) {
            const escala = this.escalaFondoPorRegion[regionId];
            const centroX = this.centroFondoX[regionId];
            const centroY = this.centroFondoY[regionId];
            const inicioX = regionId * this.ancho;
            const inicioY = regionId * this.alto;

            for (let x = 0; x < this.ancho; x++) {
                const coordenada = Math.floor((this.columnasX[x] - centroX) * escala + lado / 2);
                this.coordenadasFondoX[inicioX + x] = coordenada < 0 ? 0
                    : coordenada >= lado ? lado - 1 : coordenada;
            }
            for (let y = 0; y < this.alto; y++) {
                const coordenada = Math.floor((this.filasY[y] - centroY) * escala + lado / 2);
                this.coordenadasFondoY[inicioY + y] = coordenada < 0 ? 0
                    : coordenada >= lado ? lado - 1 : coordenada;
            }
        }

        this.versionMapasFondoCamara = this.camara.version;
        this.versionMapasFondoSemillas = this.versionSemillas;
    }

    // --- Voronoi ---

    _calcularRegiones() {
        const { ancho, alto, regiones, filasY } = this;
        const mundoAlto = this.mundoCeldas.alto;
        let ultimaFila = NaN;

        for (let y = 0; y < alto; y++) {
            const wy = filasY[y];
            const off = y * ancho;

            // Con zoom > 1 varias filas de pantalla son la misma fila del mundo: se copia la anterior.
            if (wy === ultimaFila) {
                regiones.copyWithin(off, off - ancho, off);
                continue;
            }
            ultimaFila = wy;

            if (wy < 0 || wy >= mundoAlto) {
                regiones.fill(this.idFuera, off, off + ancho);
                continue;
            }

            if (this.cantSemillas > 0) this._regionesDeFila(wy, off);
            else regiones.fill(0, off, off + ancho);

            // Columnas fuera del mundo:
            regiones.fill(this.idFuera, off, off + this.colIni);
            regiones.fill(this.idFuera, off + this.colFin + 1, off + ancho);
        }
    }

    // Envolvente inferior de parábolas (distance transform de Felzenszwalb, con semillas reales no enteras).
    _regionesDeFila(wy, off) {
        const n = this.cantSemillas;
        const { sx, sy, sid, g, v, z } = this;

        for (let i = 0; i < n; i++) {
            const dy = wy - sy[i];
            g[i] = sx[i] * sx[i] + dy * dy;
        }

        let k = 0;              // índice del último tramo de la envolvente
        v[0] = 0;
        z[0] = -Infinity;
        z[1] = Infinity;

        for (let q = 1; q < n; q++) {
            let s = 0;
            let descartar = false;

            while (true) {
                const p = v[k];
                const dq = 2 * (sx[q] - sx[p]);

                if (dq === 0) {     // misma x: se queda la de menor g
                    if (g[q] < g[p]) {
                        if (k === 0) { v[0] = q; descartar = true; break; }
                        k--;
                        continue;
                    }
                    descartar = true;
                    break;
                }

                s = (g[q] - g[p]) / dq;     // x donde la parábola q pasa a ser más baja que la p
                if (s <= z[k]) { k--; continue; }   // p queda tapada: se descarta (z[0] = -Inf impide bajar de 0)
                break;
            }

            if (descartar) { z[k + 1] = Infinity; continue; }

            k++;
            v[k] = q;
            z[k] = s;
            z[k + 1] = Infinity;
        }

        // Se recorren los píxeles de izquierda a derecha avanzando de tramo (x del mundo nunca decrece).
        const cols = this.columnasX;
        const regiones = this.regiones;
        let seg = 0;
        for (let x = this.colIni; x <= this.colFin; x++) {
            const wx = cols[x];
            while (seg < k && z[seg + 1] <= wx) seg++;
            regiones[off + x] = sid[v[seg]];
        }
    }

    // --- Composición ---

    _pintarRegiones() {
        const { ancho, alto, regiones, pixeles32, paleta32,
            materialPorRegion, fondosPixelArt32 } = this;

        for (let y = 0; y < alto; y++) {
            const off = y * ancho;
            for (let x = 0; x < ancho; x++) {
                const indice = off + x;
                const regionId = regiones[indice];
                const material = materialPorRegion[regionId];
                const fondo = fondosPixelArt32[material];
                if (!fondo) {
                    pixeles32[indice] = paleta32[regionId];
                    continue;
                }

                const xFondo = this.coordenadasFondoX[regionId * ancho + x];
                const yFondo = this.coordenadasFondoY[regionId * alto + y];
                pixeles32[indice] = fondo[yFondo * this.tamanioFondo + xFondo];
            }
        }
    }

    _crearFondosPixelArt() {
        const lado = this.tamanioFondo;
        const total = lado * lado;
        const fondos = new Array(256);
        const color = rgb => this._colorPackeado(rgb);
        const rectangulo = (fondo, x, y, ancho, alto, tono) => {
            for (let py = Math.max(0, y); py < Math.min(lado, y + alto); py++) {
                fondo.fill(tono, py * lado + Math.max(0, x), py * lado + Math.min(lado, x + ancho));
            }
        };
        const bloques = (fondo, lista) => {
            for (const [x, y, ancho, alto, tono] of lista) rectangulo(fondo, x, y, ancho, alto, tono);
        };
        const crearBase = rgb => new Uint32Array(total).fill(color(rgb));

        const bosque = crearBase([105, 174, 126]);
        bloques(bosque, [
            [0, 0, 128, 20, color([76, 142, 83])],
            [0, 20, 128, 18, color([92, 161, 98])],
            [0, 38, 128, 25, color([120, 187, 131])],
            [0, 63, 128, 42, color([83, 158, 111])],
            [0, 105, 128, 9, color([67, 133, 84])],
            [0, 114, 128, 5, color([106, 170, 72])],
            [0, 119, 128, 9, color([85, 49, 49])]
        ]);
        bloques(bosque, [
            [12, 7, 9, 111, color([111, 73, 55])], [14, 9, 3, 109, color([158, 91, 68])],
            [18, 45, 22, 5, color([111, 73, 55])], [35, 29, 5, 19, color([111, 73, 55])],
            [64, 0, 8, 118, color([111, 73, 55])], [67, 3, 3, 115, color([158, 91, 68])],
            [70, 49, 21, 5, color([111, 73, 55])], [88, 32, 5, 22, color([111, 73, 55])],
            [103, 20, 8, 99, color([111, 73, 55])], [105, 22, 3, 97, color([158, 91, 68])],
            [95, 57, 14, 4, color([111, 73, 55])],
            [0, 30, 30, 12, color([55, 119, 68])], [7, 24, 28, 12, color([72, 152, 79])],
            [28, 32, 24, 13, color([61, 137, 71])], [50, 23, 30, 14, color([76, 157, 76])],
            [77, 29, 34, 12, color([55, 119, 68])], [99, 22, 29, 14, color([76, 157, 76])],
            [5, 65, 24, 18, color([71, 151, 92])], [39, 67, 24, 18, color([93, 171, 106])],
            [84, 64, 34, 17, color([71, 151, 92])],
            [10, 121, 9, 3, color([112, 70, 59])], [41, 123, 15, 3, color([112, 70, 59])],
            [78, 120, 11, 3, color([112, 70, 59])], [104, 119, 16, 3, color([112, 70, 59])]
        ]);
        for (let i = 0; i < 80; i++) {
            const x = (i * 47 + 13) & 127;
            const y = (i * 29 + 7) % 80;
            const verde = i % 3 === 0 ? [129, 199, 98] : [87, 169, 83];
            rectangulo(bosque, x, y, 2 + i % 4, 1 + (i % 3 === 0 ? 2 : 0), color(verde));
        }
        for (let i = 0; i < 34; i++) {
            const x = (i * 31 + 9) & 127;
            const y = 118 + (i * 3) % 9;
            rectangulo(bosque, x, y, 2 + i % 5, 1 + i % 2, color(i % 2 ? [105, 61, 56] : [65, 42, 48]));
        }
        fondos[MATERIALES.TIERRA] = bosque;

        const agua = crearBase([79, 190, 208]);
        bloques(agua, [
            [0, 0, 128, 12, color([68, 182, 205])],
            [0, 12, 128, 18, color([86, 204, 220])],
            [0, 30, 128, 8, color([109, 223, 229])],
            [0, 38, 128, 5, color([153, 241, 238])],
            [0, 43, 128, 4, color([52, 164, 186])],
            [0, 47, 128, 81, color([14, 105, 135])]
        ]);
        bloques(agua, [
            [12, 8, 22, 3, color([232, 247, 248])], [16, 5, 13, 4, color([246, 251, 250])],
            [70, 20, 25, 3, color([232, 247, 248])], [77, 16, 13, 5, color([246, 251, 250])],
            [25, 29, 18, 2, color([178, 242, 240])], [98, 34, 23, 2, color([178, 242, 240])],
            [7, 54, 25, 2, color([23, 127, 151])], [52, 62, 18, 2, color([38, 143, 162])],
            [91, 53, 31, 2, color([24, 125, 150])], [22, 76, 17, 2, color([33, 134, 157])],
            [73, 87, 28, 2, color([20, 122, 147])], [5, 101, 34, 2, color([31, 137, 158])],
            [48, 113, 24, 2, color([22, 122, 147])], [100, 119, 20, 2, color([38, 143, 162])]
        ]);
        for (let y = 51; y < lado; y += 6) {
            const desplazamiento = (y * 13) & 127;
            for (let x = 0; x < lado; x += 29) {
                const inicio = (x + desplazamiento) & 127;
                const anchoOla = 7 + ((x + y) % 17);
                const tono = (x + y) % 3 === 0 ? [29, 137, 159] : [19, 119, 145];
                rectangulo(agua, inicio, y, anchoOla, 1, color(tono));
                if ((x + y) % 2 === 0) rectangulo(agua, (inicio + 9) & 127, y + 2, 4 + x % 8, 1, color([44, 153, 170]));
            }
        }
        fondos[MATERIALES.AGUA] = agua;

        const arena = crearBase([112, 195, 225]);
        bloques(arena, [
            [0, 0, 128, 24, color([72, 165, 215])],
            [0, 24, 128, 28, color([100, 190, 228])],
            [0, 52, 128, 32, color([130, 207, 234])],
            [0, 84, 128, 44, color([155, 218, 238])]
        ]);
        bloques(arena, [
            [16, 8, 19, 3, color([240, 249, 242])], [20, 4, 12, 5, color([250, 252, 246])],
            [83, 23, 24, 2, color([232, 247, 252])], [89, 20, 12, 4, color([250, 252, 255])],
            [6, 51, 30, 2, color([213, 240, 247])], [69, 57, 35, 2, color([220, 245, 249])],
            [8, 94, 22, 3, color([221, 243, 250])], [11, 90, 15, 5, color([250, 252, 255])],
            [82, 103, 30, 2, color([224, 245, 250])], [88, 99, 18, 5, color([250, 252, 255])],
            [43, 73, 3, 2, color([250, 252, 255])], [113, 73, 3, 2, color([235, 248, 252])]
        ]);
        for (let i = 0; i < 50; i++) {
            const x = (i * 43 + 17) & 127;
            const y = (i * 19 + 11) % lado;
            rectangulo(arena, x, y, 1 + i % 3, 1, color(i % 2 ? [221, 243, 250] : [250, 252, 255]));
        }
        fondos[MATERIALES.ARENA] = arena;

        const cueva = crearBase([10, 17, 34]);
        const tonosRoca = [
            color([18, 31, 52]), color([28, 47, 69]), color([42, 68, 88]),
            color([59, 88, 106]), color([79, 111, 121]), color([105, 133, 129])
        ];
        const tonosPortal = [color([5, 9, 24]), color([7, 13, 30]), color([10, 20, 39])];

        for (let y = 0; y < lado; y++) {
            const centro = lado >> 1;
            const portalAncho = y < 24 ? 22 + Math.floor(y * 1.35)
                : y < 79 ? 54
                    : y < 108 ? 54 - Math.floor((y - 79) * 0.55) : 0;
            const portalAlto = y >= 5 && y < 108;
            for (let x = 0; x < lado; x++) {
                const distanciaCentro = Math.abs(x - centro);
                const distanciaPared = Math.max(0, distanciaCentro - portalAncho);
                let indiceTono = distanciaPared < 5 ? 4 : distanciaPared < 12 ? 3 : distanciaPared < 25 ? 2 : 1;
                if ((y >> 4) % 3 === 1 && indiceTono > 1) indiceTono--;
                let tono = tonosRoca[indiceTono];

                if (portalAlto && distanciaCentro <= portalAncho) {
                    tono = tonosPortal[y < 27 ? 0 : y < 51 ? 1 : 2];
                } else if (portalAlto && distanciaCentro <= portalAncho + 3) {
                    tono = tonosRoca[distanciaCentro === portalAncho + 1 ? 5 : 3];
                }

                cueva[y * lado + x] = tono;
            }
        }

        for (let ladoPared = 0; ladoPared < 2; ladoPared++) {
            for (let tramo = 0; tramo < 15; tramo++) {
                const x = ladoPared === 0 ? (tramo * 7 + 2) % 29 : lado - 2 - (tramo * 7 + 2) % 29;
                const y = (tramo * 19 + 5) % 78;
                const anchoRoca = 5 + (tramo * 11) % 13;
                const altoRoca = 3 + (tramo * 7) % 9;
                const roca = tonosRoca[1 + (tramo % 4)];
                rectangulo(cueva, x, y, anchoRoca, altoRoca, roca);
                rectangulo(cueva, x + 1, y + 1, Math.max(1, anchoRoca - 3), 1, tonosRoca[4]);
                rectangulo(cueva, x + anchoRoca - 2, y + altoRoca, 2, 2 + tramo % 4, tonosRoca[1]);
            }
        }

        for (let x = 5; x < lado - 4; x += 13) {
            const anchoPico = 2 + (x % 4);
            const altoPico = 7 + (x * 7) % 17;
            rectangulo(cueva, x, 0, anchoPico, altoPico, tonosPortal[0]);
            rectangulo(cueva, x + 1, altoPico - 3, 1, 3, tonosRoca[2]);
        }

        for (let y = 109; y < lado; y++) {
            const anchoCamino = Math.min(lado, 82 + (y - 109) * 5);
            const inicio = (lado - anchoCamino) >> 1;
            const tonoSuelo = y % 16 < 2 ? color([41, 66, 78]) : color([51, 79, 91]);
            rectangulo(cueva, inicio, y, anchoCamino, 1, tonoSuelo);

            if (y % 8 === 0) {
                for (let x = inicio; x < inicio + anchoCamino; x += Math.max(8, 18 - (y >> 4))) {
                    rectangulo(cueva, x, y, 1, 2, color([21, 39, 57]));
                }
            }
        }

        for (let fila = 0; fila < 6; fila++) {
            const y = 82 + fila * 7;
            const anchoCamino = Math.min(lado, 48 + (y - 74) * 3);
            const inicio = (lado - anchoCamino) >> 1;
            for (let x = inicio + (fila % 2) * 7; x < inicio + anchoCamino - 5; x += 17) {
                rectangulo(cueva, x, y, 13, 1, color([92, 123, 126]));
                rectangulo(cueva, x + 2, y + 1, 9, 1, color([35, 60, 75]));
            }
        }

        const musgo = [color([88, 144, 82]), color([126, 177, 82]), color([59, 111, 74])];
        for (let i = 0; i < 20; i++) {
            const x = i % 2 === 0 ? (i * 19 + 7) % 42 : lado - 1 - (i * 23 + 9) % 42;
            const y = 98 + (i * 7) % 27;
            rectangulo(cueva, x, y, 2 + i % 5, 1 + i % 2, musgo[i % musgo.length]);
            rectangulo(cueva, x + 2, y - 1, 2, 1, musgo[(i + 1) % musgo.length]);
        }
        fondos[MATERIALES.PIEDRA] = cueva;
        fondos[MATERIALES.ROCA] = cueva;

        const volcan = crearBase([31, 18, 27]);
        bloques(volcan, [
            [0, 0, lado, 24, color([38, 21, 31])],
            [0, 24, lado, 13, color([50, 25, 30])],
            [0, 37, lado, 13, color([59, 29, 30])],
            [0, 50, lado, 12, color([46, 23, 29])]
        ]);
        for (let y = 30; y < 112; y++) {
            const anchoMontana = Math.min(lado, Math.floor((y - 27) * 1.65));
            const inicioMontana = (lado - anchoMontana) >> 1;
            const tono = y < 63 ? [54, 35, 39] : y < 91 ? [43, 30, 36] : [32, 23, 31];
            rectangulo(volcan, inicioMontana, y, anchoMontana, 1, color(tono));
        }
        rectangulo(volcan, 49, 28, 30, 5, color([24, 16, 25]));
        rectangulo(volcan, 56, 25, 16, 3, color([103, 39, 29]));
        rectangulo(volcan, 60, 27, 8, 2, color([255, 126, 34]));
        rectangulo(volcan, 63, 29, 3, 10, color([235, 65, 23]));
        bloques(volcan, [
            [61, 38, 5, 13, color([213, 53, 24])],
            [58, 50, 4, 15, color([245, 83, 24])],
            [52, 64, 5, 16, color([197, 45, 28])],
            [47, 78, 5, 18, color([245, 91, 24])],
            [43, 94, 8, 17, color([200, 48, 25])],
            [66, 39, 4, 17, color([198, 48, 25])],
            [69, 54, 5, 17, color([245, 83, 24])],
            [73, 69, 5, 16, color([199, 48, 27])],
            [77, 83, 6, 14, color([242, 84, 25])],
            [82, 95, 10, 16, color([190, 45, 29])]
        ]);
        for (let i = 0; i < 30; i++) {
            const x = (i * 43 + 11) & 127;
            const y = 8 + (i * 29) % 39;
            const brasa = i % 4 === 0;
            rectangulo(volcan, x, y, 1 + (i % 3 === 0 ? 1 : 0), 1,
                color(brasa ? [255, 124, 37] : [115, 58, 48]));
        }
        for (let y = 112; y < lado; y += 6) {
            const desplazamiento = (y * 17) & 127;
            for (let x = 0; x < lado; x += 23) {
                const inicio = (x + desplazamiento) & 127;
                rectangulo(volcan, inicio, y, 8 + ((x + y) % 13), 2,
                    color((x + y) % 3 === 0 ? [255, 112, 28] : [181, 48, 28]));
            }
        }
        fondos[MATERIALES.LAVA] = volcan;

        return fondos;
    }

    // Dibuja encima las celdas con material (falling sand). Sólo recorre lo visible.
    // _pintarParticulas() {
    //     const celdas = this.mundoCeldas;
    //     if (celdas.particulas === 0) return;

    //     const { ancho, alto, filasY, columnasX, pixeles32, coloresMaterial32, variantesMaterial32 } = this;
    //     const estado = celdas.estado;
    //     // Temperatura: las celdas calientes se pintan al rojo (los sólidos) o más oscuras cuanto más frías (la lava).
    //     const campo = celdas.termico;
    //     const temperatura = campo !== null ? campo.temperatura : null;
    //     const brilloDesde = campo !== null ? campo.brilloDesde : Infinity;   // (el buffer guarda exceso sobre el ambiente)

    //     for (let y = 0; y < alto; y++) {
    //         const wy = filasY[y];
    //         if (wy < 0 || wy >= celdas.alto) continue;

    //         const base = wy * celdas.ancho;
    //         const off = y * ancho;
    //         for (let x = this.colIni; x <= this.colFin; x++) {
    //             const indiceMundo = base + columnasX[x];
    //             const material = estado[indiceMundo];
    //             if (material !== MATERIALES.NADA) {
    //                 let hash = Math.imul(indiceMundo, 0x45d9f3b);
    //                 hash ^= hash >>> 16;
    //                 hash = Math.imul(hash, 0x45d9f3b);
    //                 hash ^= hash >>> 16;
    //                 const variantes = variantesMaterial32[material];
    //                 const variante = variantes ? (hash >>> 0) % variantes.length : 0;
    //                 let color;
    //                 if (material === MATERIALES.CRISTAL && celdas.vidaCristal[indiceMundo] === 1) {
    //                     const varianteBase = variantes
    //                         ? variantes[variante]
    //                         : coloresMaterial32[material];
    //                     const r = (varianteBase & 0xff) * 0.65;
    //                     const g = ((varianteBase >>> 8) & 0xff) * 0.65;
    //                     const b = ((varianteBase >>> 16) & 0xff) * 0.65;
    //                     color = empaquetarColorRGBA(
    //                         Math.round(r),
    //                         Math.round(g),
    //                         Math.round(b)
    //                     );
    //                 } else {
    //                     color = variantes
    //                         ? variantes[variante]
    //                         : coloresMaterial32[material];
    //                 }

    //                 if (material !== MATERIALES.AGUA && temperatura !== null) {
    //                     const t = temperatura[indiceMundo];
    //                     if (material === MATERIALES.LAVA) {
    //                         let nivel = (t - this.lavaFriaHasta) * this.lavaEscalaNivel;
    //                         nivel = nivel < 0 ? 0 : nivel > this.lavaNiveles - 1 ? this.lavaNiveles - 1 : nivel | 0;
    //                         color = this.lavaPorTemperatura32[nivel * 5 + variante];
    //                     } else if (t > brilloDesde && this.brilla[material] === 1) {
    //                         color = this._colorAlRojo(color, t);
    //                     }
    //                 }
    //                 pixeles32[off + x] = color;
    //             }
    //         }
    //     }
    // }

    // Dibuja encima las celdas con material (falling sand). Sólo recorre lo visible.
    _pintarParticulas() {
        const celdas = this.mundoCeldas;
        if (celdas.particulas === 0) return;

        const { ancho, alto, filasY, columnasX, pixeles32, coloresMaterial32, variantesMaterial32 } = this;
        const estado = celdas.estado;
        const campo = celdas.termico;
        const temperatura = campo !== null ? campo.temperatura : null;
        const brilloDesde = campo !== null ? campo.brilloDesde : Infinity;
        const usarAgua5Tonos = Boolean(this.aguaTonos32);
        const profMax = this.aguaProfundidadMax;
        const profCol = this.profAguaCol;

        if (usarAgua5Tonos) {
            profCol.fill(0);
        }

        let ultimaWy = NaN;

        for (let y = 0; y < alto; y++) {
            const wy = filasY[y];
            if (wy < 0 || wy >= celdas.alto) {
                if (usarAgua5Tonos && wy !== ultimaWy) {
                    for (let x = this.colIni; x <= this.colFin; x++) {
                        profCol[columnasX[x]] = 0;
                    }
                    ultimaWy = wy;
                }
                continue;
            }

            const avanzarProfundidad = usarAgua5Tonos && wy !== ultimaWy;
            const base = wy * celdas.ancho;
            const off = y * ancho;

            for (let x = this.colIni; x <= this.colFin; x++) {
                const wx = columnasX[x];
                const indiceMundo = base + wx;
                const material = estado[indiceMundo];

                if (material === MATERIALES.NADA) {
                    if (avanzarProfundidad) profCol[wx] = 0;
                    continue;
                }

                let hash = Math.imul(indiceMundo, 0x45d9f3b);
                hash ^= hash >>> 16;
                hash = Math.imul(hash, 0x45d9f3b);
                hash ^= hash >>> 16;
                const variantes = variantesMaterial32[material];
                const variante = variantes ? (hash >>> 0) % variantes.length : 0;
                let color;

                if (material === MATERIALES.AGUA && usarAgua5Tonos) {
                    const profActual = profCol[wx];
                    const tempExceso = temperatura !== null ? temperatura[indiceMundo] : 0;
                    const offsetVariante = variante - 2;
                    color = this._colorAguaPorProfundidadYCalor(profActual, tempExceso, offsetVariante);
                    if (avanzarProfundidad) {
                        profCol[wx] = profActual + 1 < profMax ? profActual + 1 : profMax;
                    }
                } else {
                    if (avanzarProfundidad) profCol[wx] = 0;

                    if (material === MATERIALES.CRISTAL && celdas.vidaCristal[indiceMundo] === 1) {
                        const varianteBase = variantes
                            ? variantes[variante]
                            : coloresMaterial32[material];
                        const r = (varianteBase & 0xff) * 0.65;
                        const g = ((varianteBase >>> 8) & 0xff) * 0.65;
                        const b = ((varianteBase >>> 16) & 0xff) * 0.65;
                        color = empaquetarColorRGBA(
                            Math.round(r),
                            Math.round(g),
                            Math.round(b)
                        );
                    } else {
                        color = variantes
                            ? variantes[variante]
                            : coloresMaterial32[material];
                    }

                    if (temperatura !== null) {
                        const t = temperatura[indiceMundo];
                        if (material === MATERIALES.LAVA) {
                            let nivel = (t - this.lavaFriaHasta) * this.lavaEscalaNivel;
                            nivel = nivel < 0 ? 0 : nivel > this.lavaNiveles - 1 ? this.lavaNiveles - 1 : nivel | 0;
                            color = this.lavaPorTemperatura32[nivel * 5 + variante];
                        } else if (t > brilloDesde && this.brilla[material] === 1) {
                            color = this._colorAlRojo(color, t);
                        }
                    }
                }

                const humedad = celdas.humedad[indiceMundo];
                if (humedad > 0) color = this._colorHumedo(color, humedad);
                pixeles32[off + x] = color;
            }

            if (avanzarProfundidad) {
                ultimaWy = wy;
            }
        }
    }

    // --- Temperatura ---

    // Tablas para pintar el calor sin hacer cuentas por píxel.
    _crearTablasDeCalor(config) {
        const termico = config.termico;
        const ambiente = termico.temperaturaAmbiente;
        this.brilloTope = termico.brilloTope - ambiente;      // el buffer de temperatura guarda exceso sobre el ambiente

        // Sólo los sólidos se ponen al rojo (el agua y el vapor no brillan; la lava tiene su propia escala).
        this.brilla = new Uint8Array(256);
        for (const id of [MATERIALES.ARENA, MATERIALES.PIEDRA, MATERIALES.TIERRA, MATERIALES.ROCA, MATERIALES.CRISTAL, MATERIALES.MURO]) {
            this.brilla[id] = 1;
        }

        // Lava: de casi negra-rojiza cuando está por solidificarse al color normal cuando está bien caliente.
        const solidifica = config.termico.fases.find(f => f.material === MATERIALES.LAVA && f.tipo === "bajo");
        const lavaCaliente = Math.min(config.termico.materiales[MATERIALES.LAVA].temperatura, config.termico.lavaColorPleno) - ambiente;
        this.lavaFriaHasta = solidifica ? solidifica.umbral - ambiente : lavaCaliente - 500;
        this.lavaNiveles = 16;
        this.lavaEscalaNivel = (this.lavaNiveles - 1) / Math.max(1, lavaCaliente - this.lavaFriaHasta);
        const lavaFria = [105, 26, 12];
        const lavaBase = COLORES_MATERIAL[MATERIALES.LAVA];
        const variaciones = [-6, -3, 0, 3, 6];
        this.lavaPorTemperatura32 = new Uint32Array(this.lavaNiveles * 5);
        for (let n = 0; n < this.lavaNiveles; n++) {
            const f = n / (this.lavaNiveles - 1);
            for (let v = 0; v < 5; v++) {
                const canal = i => Math.round(lavaFria[i] + (limitarValor(lavaBase[i] + variaciones[v], 0, 255) - lavaFria[i]) * f);
                this.lavaPorTemperatura32[n * 5 + v] = empaquetarColorRGBA(canal(0), canal(1), canal(2));
            }
        }

        // Brasa de los sólidos: 32 niveles entre `brilloDesde` y `brilloTope` (rojo oscuro -> naranja) y cuánto pesa sobre el color propio.
        this.nivelesBrillo = 32;
        this.brasaRGB = new Uint8Array(this.nivelesBrillo * 3);
        this.brasaPeso = new Float32Array(this.nivelesBrillo);
        for (let n = 0; n < this.nivelesBrillo; n++) {
            const a = n / (this.nivelesBrillo - 1);
            this.brasaRGB[n * 3] = Math.round(150 + 105 * a);
            this.brasaRGB[n * 3 + 1] = Math.round(30 + 120 * a);
            this.brasaRGB[n * 3 + 2] = Math.round(15 + 35 * a);
            this.brasaPeso[n] = 0.9 * a;
        }

        // Visor térmico: temperaturas absolutas en °C, con resolución de color reforzada para el rango ambiental.
        this.mapaCalorGrados = 1400;
        this.mapaCalor32 = new Uint32Array(this.mapaCalorGrados);
        const rampa = [
            [0, [0, 0, 70]], [10, [0, 70, 255]], [16, [0, 220, 255]], [20, [0, 230, 80]], [25, [250, 235, 0]],
            [30, [255, 130, 0]], [40, [255, 20, 0]], [350, [255, 70, 0]], [650, [255, 150, 0]],
            [950, [255, 225, 120]], [1250, [255, 255, 255]], [1400, [255, 255, 255]]
        ];
        for (let g = 0; g < this.mapaCalorGrados; g++) {
            let i = 1;
            while (i < rampa.length - 1 && g > rampa[i][0]) i++;
            const [g0, c0] = rampa[i - 1];
            const [g1, c1] = rampa[i];
            const f = limitarValor((g - g0) / (g1 - g0), 0, 1);
            this.mapaCalor32[g] = empaquetarColorRGBA(
                Math.round(c0[0] + (c1[0] - c0[0]) * f),
                Math.round(c0[1] + (c1[1] - c0[1]) * f),
                Math.round(c0[2] + (c1[2] - c0[2]) * f)
            );
        }

        const aguaCfg = termico.aguaColor;
        if (aguaCfg && Array.isArray(aguaCfg.tonos) && aguaCfg.tonos.length > 0) {
            this.aguaTonos32 = aguaCfg.tonos.map(rgb => this._colorPackeado(rgb));
            this.aguaProfundidadMax = Math.max(1, aguaCfg.profundidadMaxima ?? 48);
            this.aguaFactorTemp = aguaCfg.factorTemperatura ?? 0;
        } else {
            this.aguaTonos32 = null;
            this.aguaProfundidadMax = 48;
            this.aguaFactorTemp = 0;
        }
    }

    _colorAguaPorProfundidadYCalor(prof, tempExceso, varianteOffset) {
        const tonos = this.aguaTonos32;
        const n = tonos.length;

        let pos = Math.min(1, prof / this.aguaProfundidadMax) * (n - 1);
        if (tempExceso !== 0 && this.aguaFactorTemp !== 0) {
            pos -= tempExceso * this.aguaFactorTemp;
        }
        pos += varianteOffset * 0.04;

        if (pos < 0) pos = 0;
        if (pos > n - 1) pos = n - 1;

        const i0 = pos | 0;
        const i1 = Math.min(n - 1, i0 + 1);
        const f = pos - i0;

        const c0 = tonos[i0];
        const c1 = tonos[i1];
        const r = Math.round((c0 & 0xff) + ((c1 & 0xff) - (c0 & 0xff)) * f);
        const g = Math.round(((c0 >>> 8) & 0xff) + (((c1 >>> 8) & 0xff) - ((c0 >>> 8) & 0xff)) * f);
        const b = Math.round(((c0 >>> 16) & 0xff) + (((c1 >>> 16) & 0xff) - ((c0 >>> 16) & 0xff)) * f);
        return empaquetarColorRGBA(r, g, b);
    }

    // Mezcla el color de un sólido con el de la brasa según su temperatura.
    _colorAlRojo(color32, temperatura) {
        const campo = this.mundoCeldas.termico;
        let nivel = ((temperatura - campo.brilloDesde) / (this.brilloTope - campo.brilloDesde) * (this.nivelesBrillo - 1)) | 0;
        if (nivel >= this.nivelesBrillo) nivel = this.nivelesBrillo - 1;
        const w = this.brasaPeso[nivel];
        const k = nivel * 3;
        const r = (color32 & 0xff) * (1 - w) + this.brasaRGB[k] * w;
        const g = ((color32 >>> 8) & 0xff) * (1 - w) + this.brasaRGB[k + 1] * w;
        const b = ((color32 >>> 16) & 0xff) * (1 - w) + this.brasaRGB[k + 2] * w;
        return empaquetarColorRGBA(r | 0, g | 0, b | 0);
    }

    _colorHumedo(color32, nivel) {
        const humedad = nivel / 255;
        const r = Math.round((color32 & 0xff) * (1 - 0.28 * humedad));
        const g = Math.round(((color32 >>> 8) & 0xff) * (1 - 0.2 * humedad));
        const b = Math.round(((color32 >>> 16) & 0xff) * (1 - 0.1 * humedad) + 10 * humedad);
        return empaquetarColorRGBA(r, g, b);
    }

    // Capa de depuración: colorea TODAS las celdas visibles (también el aire) según su temperatura, para ver cómo se esparce el calor.
    _pintarMapaCalor() {
        const celdas = this.mundoCeldas;
        const campo = celdas.termico;
        const temperatura = campo.temperatura;
        const { ancho, alto, filasY, columnasX, pixeles32, mapaCalor32, mapaCalorGrados } = this;
        const maximo = mapaCalorGrados - 1;

        for (let y = 0; y < alto; y++) {
            const wy = filasY[y];
            if (wy < 0 || wy >= celdas.alto) continue;

            const base = wy * celdas.ancho;
            const off = y * ancho;
            for (let x = this.colIni; x <= this.colFin; x++) {
                let grado = temperatura[base + columnasX[x]] + campo.ambiente;
                if (grado < 0) grado = 0;

                const calor = mapaCalor32[grado > maximo ? maximo : grado | 0];
                const actual = pixeles32[off + x];
                const r = ((actual & 0xff) * 2 + (calor & 0xff) * 3) / 5;
                const g = (((actual >>> 8) & 0xff) * 2 + ((calor >>> 8) & 0xff) * 3) / 5;
                const b = (((actual >>> 16) & 0xff) * 2 + ((calor >>> 16) & 0xff) * 3) / 5;
                pixeles32[off + x] = empaquetarColorRGBA(r | 0, g | 0, b | 0);
            }
        }
    }

    // Muros = píxeles de pantalla donde cambia la región respecto al vecino derecho o inferior.
    // El grosor está en píxeles de pantalla (se ve igual de grueso con cualquier zoom).
    // Donde el jugador abrió un pasaje, el muro deja de dibujarse.
    _pintarMuros(grosorMuro) {
        const { ancho, alto, regiones } = this;
        const radio = Math.floor((Number(grosorMuro) || 1) / 2);
        const hayPasajes = this.mundoCeldas.cantidadPasajes > 0;

        for (let y = 0; y < alto - 1; y++) {
            let i = y * ancho;
            for (let x = 0; x < ancho - 1; x++, i++) {
                const r = regiones[i];
                const aLaDerecha = r !== regiones[i + 1];
                const abajo = r !== regiones[i + ancho];
                if (!aLaDerecha && !abajo) continue;
                if (hayPasajes && this._muroAbierto(x, y, aLaDerecha, abajo)) continue;

                this._pintarCuadrado(x, y, radio, this.colorMuro32);
            }
        }
    }

    // ¿Alguna de las dos celdas que separa este muro es un pasaje? (misma regla que usan la física y la arena)
    _muroAbierto(x, y, aLaDerecha, abajo) {
        const celdas = this.mundoCeldas;
        const wx = this.columnasX[x], wy = this.filasY[y];
        if (wx < 0 || wx >= celdas.ancho || wy < 0 || wy >= celdas.alto) return false;

        if (celdas.esPasaje(wy * celdas.ancho + wx)) return true;
        if (aLaDerecha) {
            const nx = this.columnasX[x + 1];
            if (nx >= 0 && nx < celdas.ancho && celdas.esPasaje(wy * celdas.ancho + nx)) return true;
        }
        if (abajo) {
            const ny = this.filasY[y + 1];
            if (ny >= 0 && ny < celdas.alto && celdas.esPasaje(ny * celdas.ancho + wx)) return true;
        }
        return false;
    }

    _pintarSemillas() {
        const puntos = this.mundoVoronoi.puntos;
        const radio = this.config.puntos.radioSemilla;

        for (let i = 0; i < puntos.length; i++) {
            const px = Math.floor(this.camara.pantallaXDe(puntos[i].x));
            const py = Math.floor(this.camara.pantallaYDe(puntos[i].y));
            if (px < -radio || px >= this.ancho + radio || py < -radio || py >= this.alto + radio) continue;

            this._pintarCuadrado(px, py, radio, this.colorSemilla32);
        }
    }

    _pintarCuadrado(cx, cy, radio, color32) {
        const x0 = Math.max(0, cx - radio), x1 = Math.min(this.ancho - 1, cx + radio);
        const y0 = Math.max(0, cy - radio), y1 = Math.min(this.alto - 1, cy + radio);

        for (let y = y0; y <= y1; y++) {
            const off = y * this.ancho;
            for (let x = x0; x <= x1; x++) this.pixeles32[off + x] = color32;
        }
    }

    // Única pasada final de iluminación. Usa la máscara ya calculada por el Voronoi:
    // no dibuja gradientes ni expande vecinos, así el costo por frame es O(ancho * alto).
    _aplicarIluminacion() {
        if (!this.iluminacionActiva) return;

        const factor = this.factorOscuridad;
        if (factor >= 1) return;

        const iluminadas = this.regionesIluminadas;
        const regiones = this.regiones;
        const pixeles = this.pixeles32;
        const total = pixeles.length;

        for (let indice = 0; indice < total; indice++) {
            if (iluminadas[regiones[indice]] !== 0) continue;

            const actual = pixeles[indice];
            const r = ((actual & 0xff) * factor) | 0;
            const g = ((((actual >>> 8) & 0xff) * factor) | 0) << 8;
            const b = ((((actual >>> 16) & 0xff) * factor) | 0) << 16;
            pixeles[indice] = (r | g | b | 0xff000000) >>> 0;
        }
    }

    _colorPackeado(rgb) {
        return empaquetarColorRGBA(rgb[0], rgb[1], rgb[2]);
    }
}
