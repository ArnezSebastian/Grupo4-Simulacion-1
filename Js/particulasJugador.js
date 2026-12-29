// Partículas del jugador, dibujadas con PixiJS ENCIMA del mundo y del personaje. Hay dos efectos:
//   - polvo (paso / aterrizaje): una nubecita suave del color del suelo, que sube un poco, se frena y se desvanece.
//   - esquirlas (picar): trocitos del material golpeado que salen despedidos hacia el jugador y caen con gravedad;
//     en materiales duros (piedra, roca, muro) se suman unas chispas claras y muy cortas.
// Caminar y aterrizar usan EXACTAMENTE el mismo efecto (polvo); sólo cambia la cantidad, que en el aterrizaje crece
// con la velocidad del impacto.
//
// Las partículas viven en coordenadas del MUNDO (en celdas), así que se quedan donde nacieron aunque la cámara se mueva.
// Se reutiliza un pool fijo de sprites y de arrays tipados: no se crean objetos por frame ni por partícula.
class ParticulasJugador {
    static TIPO_POLVO = 0;
    static TIPO_ESQUIRLA = 1;
    static TIPO_CHISPA = 2;
    static TIPO_BURBUJA = 3;
    static TIPO_GOTA_ADHERIDA = 4;
    static TIPO_GOTA_SALPICADA = 5;
    static TIPO_GOTA_FISICA = 6;
    static TIPO_RIPPLE = 7;

    // Los materiales que sueltan chispas al picarlos.
    static DUROS = new Set([MATERIALES.PIEDRA, MATERIALES.ROCA, MATERIALES.MURO]);

    constructor(escenario, camara, config, anchoJugador, mundoCeldas = null, depositarAgua = null) {
        this.camara = camara;
        this.config = config;
        this.anchoJugador = anchoJugador;
        this.mundoCeldas = mundoCeldas;
        this.depositarAgua = depositarAgua;

        const max = config.maximo;
        this.max = max;
        this.siguiente = 0;     // anillo: si se acaba el pool se reutiliza la partícula más vieja

        this.activa = new Uint8Array(max);
        this.tipo = new Uint8Array(max);
        this.x = new Float32Array(max);
        this.y = new Float32Array(max);
        this.vx = new Float32Array(max);
        this.vy = new Float32Array(max);
        this.vida = new Float32Array(max);
        this.vidaTotal = new Float32Array(max);
        this.tamanio = new Float32Array(max);       // en celdas
        this.gravedad = new Float32Array(max);
        this.arrastre = new Float32Array(max);
        this.superficieY = new Float32Array(max);
        this.offsetX = new Float32Array(max);
        this.offsetY = new Float32Array(max);
        this.seguirJugador = new Uint8Array(max);

        const lienzoBurbuja = document.createElement("canvas");
        lienzoBurbuja.width = 16;
        lienzoBurbuja.height = 16;
        const contexto = lienzoBurbuja.getContext("2d");
        contexto.clearRect(0, 0, 16, 16);
        contexto.strokeStyle = "rgba(205, 235, 255, 0.95)";
        contexto.lineWidth = 2;
        contexto.beginPath();
        contexto.arc(8, 8, 6, 0, Math.PI * 2);
        contexto.stroke();
        contexto.fillStyle = "rgba(255, 255, 255, 0.45)";
        contexto.beginPath();
        contexto.arc(5.5, 5.5, 1.2, 0, Math.PI * 2);
        contexto.fill();
        this.texturaBurbuja = PIXI.Texture.from(lienzoBurbuja);

        const lienzoGota = document.createElement("canvas");
        lienzoGota.width = 16;
        lienzoGota.height = 16;
        const contextoGota = lienzoGota.getContext("2d");
        contextoGota.clearRect(0, 0, 16, 16);
        contextoGota.fillStyle = "rgba(135, 220, 255, 0.95)";
        contextoGota.beginPath();
        contextoGota.arc(8, 8, 5, 0, Math.PI * 2);
        contextoGota.fill();
        contextoGota.fillStyle = "rgba(255, 255, 255, 0.75)";
        contextoGota.beginPath();
        contextoGota.arc(6, 6, 1.5, 0, Math.PI * 2);
        contextoGota.fill();
        this.texturaGota = PIXI.Texture.from(lienzoGota);

        const lienzoRipple = document.createElement("canvas");
        lienzoRipple.width = 32;
        lienzoRipple.height = 32;
        const contextoRipple = lienzoRipple.getContext("2d");
        contextoRipple.clearRect(0, 0, 32, 32);
        contextoRipple.strokeStyle = "rgba(175, 235, 255, 0.95)";
        contextoRipple.lineWidth = 2;
        contextoRipple.beginPath();
        contextoRipple.ellipse(16, 16, 10, 4, 0, 0, Math.PI * 2);
        contextoRipple.stroke();
        this.texturaRipple = PIXI.Texture.from(lienzoRipple);

        this.contenedor = new PIXI.Container();
        this.sprites = new Array(max);
        for (let i = 0; i < max; i++) {
            const sprite = new PIXI.Sprite(PIXI.Texture.WHITE);
            sprite.visible = false;
            this.contenedor.addChild(sprite);
            this.sprites[i] = sprite;
        }
        escenario.addChild(this.contenedor);
    }

    // --- Emisores ---

    adherirAgua(jugador, cantidad = 4) {
        const c = this.config.gotasAgua;
        for (let n = 0; n < cantidad; n++) {
            const i = this._reservar();
            this.tipo[i] = ParticulasJugador.TIPO_GOTA_ADHERIDA;
            this.offsetX[i] = (Math.random() - 0.5) * jugador.ancho * 1.1;
            this.offsetY[i] = (Math.random() - 0.25) * jugador.alto;
            this.seguirJugador[i] = 1;
            this.x[i] = jugador.centroX + this.offsetX[i];
            this.y[i] = jugador.y + this.offsetY[i];
            this.vx[i] = 0;
            this.vy[i] = 0;
            this.gravedad[i] = 0;
            this.arrastre[i] = 0;
            this.vidaTotal[i] = this.vida[i] = 1.4 + Math.random() * 1.4;
            this.tamanio[i] = c.adheridaTamanioMin
                + Math.random() * (c.adheridaTamanioMax - c.adheridaTamanioMin);
            this._colorear(i, [135, 220, 255], this.texturaGota);
        }
    }

    salpicadura(centroX, piesY, cantidad = 5) {
        const c = this.config.gotasAgua;
        for (let n = 0; n < cantidad; n++) {
            const i = this._reservar();
            this.tipo[i] = ParticulasJugador.TIPO_GOTA_SALPICADA;
            this.x[i] = centroX + (Math.random() - 0.5) * 2.2;
            this.y[i] = piesY - 0.2;
            this.vx[i] = (Math.random() - 0.5) * 45;
            this.vy[i] = -(8 + Math.random() * 28);
            this.gravedad[i] = 75;
            this.arrastre[i] = 0.08;
            this.vidaTotal[i] = this.vida[i] = 0.35 + Math.random() * 0.45;
            this.tamanio[i] = c.salpicaduraTamanioMin
                + Math.random() * (c.salpicaduraTamanioMax - c.salpicaduraTamanioMin);
            this._colorear(i, [135, 220, 255], this.texturaGota);
        }
    }

    soltarAdheridas(jugador) {
        const cantidadFisicas = 1;
        let fisicas = 0;
        for (let i = 0; i < this.max; i++) {
            if (!this.activa[i] || this.tipo[i] !== ParticulasJugador.TIPO_GOTA_ADHERIDA) continue;
            const x = jugador.centroX + this.offsetX[i];
            const y = jugador.y + this.offsetY[i];
            this.seguirJugador[i] = 0;
            this.x[i] = x;
            this.y[i] = y;
            this.vx[i] = jugador.vx * 0.35 + (Math.random() - 0.5) * 18;
            this.vy[i] = -(8 + Math.random() * 18);
            this.arrastre[i] = 0.08;
            if (fisicas < cantidadFisicas && Math.random() < 0.35) {
                fisicas++;
                this.tipo[i] = ParticulasJugador.TIPO_GOTA_FISICA;
                this.gravedad[i] = 95;
                this.vidaTotal[i] = this.vida[i] = 2.2 + Math.random() * 1.2;
            } else {
                this.tipo[i] = ParticulasJugador.TIPO_GOTA_SALPICADA;
                this.gravedad[i] = 75;
                this.vidaTotal[i] = this.vida[i] = 0.45 + Math.random() * 0.55;
            }
        }
    }

    ripple(x, y) {
        const c = this.config.gotasAgua;
        const i = this._reservar();
        this.tipo[i] = ParticulasJugador.TIPO_RIPPLE;
        this.x[i] = x;
        this.y[i] = y;
        this.vx[i] = 0;
        this.vy[i] = 0;
        this.gravedad[i] = 0;
        this.arrastre[i] = 0;
        this.vidaTotal[i] = this.vida[i] = 0.55;
        this.tamanio[i] = c.rippleTamanioBase;
        this._colorear(i, [175, 235, 255], this.texturaRipple);
    }

    burbujas(centroX, cabezaY, cantidad = 1, superficieY = 0) {
        const c = this.config.burbujas;
        for (let n = 0; n < cantidad; n++) {
            const i = this._reservar();
            this.tipo[i] = ParticulasJugador.TIPO_BURBUJA;
            this.x[i] = centroX + (Math.random() - 0.5) * 2;
            this.y[i] = cabezaY - Math.random() * 1.5;
            this.vx[i] = (Math.random() - 0.5) * c.velocidadHorizontal;
            this.vy[i] = -(c.velocidadAscensoMin + Math.random() * (c.velocidadAscensoMax - c.velocidadAscensoMin));
            this.gravedad[i] = c.gravedad;
            this.arrastre[i] = c.arrastre;
            this.vidaTotal[i] = this.vida[i] = c.vidaMin + Math.random() * (c.vidaMax - c.vidaMin);
            this.tamanio[i] = c.tamanioMin + Math.random() * (c.tamanioMax - c.tamanioMin);
            this.superficieY[i] = superficieY;
            this._colorear(i, [205, 235, 255], this.texturaBurbuja);
        }
    }

    // Polvo en los pies. `intensidad` va de 0 a 1: más intensidad = más partículas y más dispersión.
    polvo(centroX, piesY, material, intensidad) {
        const c = this.config.polvo;
        const cantidad = Math.round(c.cantidadMin + (c.cantidadMax - c.cantidadMin) * intensidad);
        const dispersion = 1 + intensidad * 0.6;

        for (let n = 0; n < cantidad; n++) {
            const i = this._reservar();
            this.tipo[i] = ParticulasJugador.TIPO_POLVO;
            this.x[i] = centroX + (Math.random() - 0.5) * this.anchoJugador * 0.8;
            this.y[i] = piesY - 0.5;
            this.vx[i] = (Math.random() * 2 - 1) * c.velocidadHorizontal * dispersion;
            this.vy[i] = -(c.velocidadVertical * (0.3 + Math.random() * 0.7));
            this.gravedad[i] = c.gravedad;
            this.arrastre[i] = c.arrastre;
            this.vidaTotal[i] = this.vida[i] = c.vidaMin + Math.random() * (c.vidaMax - c.vidaMin);
            this.tamanio[i] = c.tamanioMin + Math.random() * (c.tamanioMax - c.tamanioMin);
            this._colorear(i, this._colorSuelo(material, 0.35, 12));
        }
    }

    // Esquirlas en el punto del golpe. (direccionX, direccionY) = hacia dónde pica el jugador; salen en sentido contrario.
    esquirlas(celdaX, celdaY, material, direccionX, direccionY) {
        const c = this.config.esquirlas;
        const baseX = celdaX + 0.5, baseY = celdaY + 0.5;
        const anguloBase = Math.atan2(-direccionY, -direccionX);

        for (let n = 0; n < c.cantidad; n++) {
            const i = this._reservar();
            const angulo = anguloBase + (Math.random() * 2 - 1) * c.abanico;
            const velocidad = c.velocidadMin + Math.random() * (c.velocidadMax - c.velocidadMin);
            this.tipo[i] = ParticulasJugador.TIPO_ESQUIRLA;
            this.x[i] = baseX + (Math.random() - 0.5) * 2;
            this.y[i] = baseY + (Math.random() - 0.5) * 2;
            this.vx[i] = Math.cos(angulo) * velocidad;
            this.vy[i] = Math.sin(angulo) * velocidad - c.impulsoArriba;
            this.gravedad[i] = c.gravedad;
            this.arrastre[i] = 0;
            this.vidaTotal[i] = this.vida[i] = c.vidaMin + Math.random() * (c.vidaMax - c.vidaMin);
            this.tamanio[i] = c.tamanioMin + Math.random() * (c.tamanioMax - c.tamanioMin);
            this._colorear(i, this._colorSuelo(material, Math.random() * 0.3 - 0.15, 22));
        }

        if (!ParticulasJugador.DUROS.has(material)) return;
        const ch = this.config.chispas;
        for (let n = 0; n < ch.cantidad; n++) {
            const i = this._reservar();
            const angulo = anguloBase + (Math.random() * 2 - 1) * ch.abanico;
            const velocidad = ch.velocidadMin + Math.random() * (ch.velocidadMax - ch.velocidadMin);
            this.tipo[i] = ParticulasJugador.TIPO_CHISPA;
            this.x[i] = baseX;
            this.y[i] = baseY;
            this.vx[i] = Math.cos(angulo) * velocidad;
            this.vy[i] = Math.sin(angulo) * velocidad;
            this.gravedad[i] = ch.gravedad;
            this.arrastre[i] = 0;
            this.vidaTotal[i] = this.vida[i] = ch.vidaMin + Math.random() * (ch.vidaMax - ch.vidaMin);
            this.tamanio[i] = ch.tamanioMin + Math.random() * (ch.tamanioMax - ch.tamanioMin);
            this._colorear(i, ch.color);
        }
    }

    // --- Ciclo ---

    actualizar(deltaSeg, jugador = null) {
        for (let i = 0; i < this.max; i++) {
            if (!this.activa[i]) continue;

            this.vida[i] -= deltaSeg;
            if (this.vida[i] <= 0) {
                this.activa[i] = 0;
                this.sprites[i].visible = false;
                continue;
            }

            if (this.tipo[i] === ParticulasJugador.TIPO_GOTA_ADHERIDA && jugador) {
                this.x[i] = jugador.centroX + this.offsetX[i];
                this.y[i] = jugador.y + this.offsetY[i];
            }

            if (this.tipo[i] === ParticulasJugador.TIPO_BURBUJA
                && this.y[i] <= this.superficieY[i]) {
                this.activa[i] = 0;
                this.sprites[i].visible = false;
                continue;
            }

            this.vy[i] += this.gravedad[i] * deltaSeg;
            if (this.arrastre[i] > 0) {
                const freno = Math.max(0, 1 - this.arrastre[i] * deltaSeg);
                this.vx[i] *= freno;
                this.vy[i] *= freno;
            }
            this.x[i] += this.vx[i] * deltaSeg;
            this.y[i] += this.vy[i] * deltaSeg;

            if (this.tipo[i] === ParticulasJugador.TIPO_GOTA_FISICA && this.mundoCeldas) {
                const cx = Math.floor(this.x[i]);
                const cy = Math.floor(this.y[i]);
                const material = this.mundoCeldas.obtener(cx, cy);
                if (material === MATERIALES.AGUA) {
                    this.activa[i] = 0;
                    this.sprites[i].visible = false;
                    continue;
                }
                if (material !== MATERIALES.NADA) {
                    const destinos = [
                        [cx, cy - 1], [cx - 1, cy - 1], [cx + 1, cy - 1],
                        [cx, cy], [cx - 1, cy], [cx + 1, cy]
                    ];
                    let depositada = false;
                    for (const [dx, dy] of destinos) {
                        if (this.depositarAgua && this.depositarAgua(dx, dy)) {
                            depositada = true;
                            break;
                        }
                    }
                    this.activa[i] = 0;
                    this.sprites[i].visible = false;
                    if (depositada) continue;
                }
            }
        }
    }

    // Coloca los sprites según la cámara actual. Se llama después de mover la cámara, igual que el sprite del jugador.
    dibujar() {
        const camara = this.camara;
        const zoom = camara.zoom;

        for (let i = 0; i < this.max; i++) {
            if (!this.activa[i]) continue;

            const restante = this.vida[i] / this.vidaTotal[i];  // 1 al nacer, 0 al morir
            let escala = 1, alfa = 1;
            switch (this.tipo[i]) {
                case ParticulasJugador.TIPO_POLVO:
                    escala = 0.55 + 0.45 * restante;
                    alfa = 0.85 * restante;
                    break;
                case ParticulasJugador.TIPO_ESQUIRLA:
                    alfa = restante < 0.25 ? restante / 0.25 : 1;
                    break;
                case ParticulasJugador.TIPO_BURBUJA:
                    escala = 0.8 + 0.2 * (1 - restante);
                    alfa = restante < 0.15 ? restante / 0.15 : 0.85;
                    break;
                case ParticulasJugador.TIPO_GOTA_ADHERIDA:
                case ParticulasJugador.TIPO_GOTA_SALPICADA:
                case ParticulasJugador.TIPO_GOTA_FISICA:
                    escala = 0.75 + 0.25 * restante;
                    alfa = restante < 0.15 ? restante / 0.15 : 0.9;
                    break;
                case ParticulasJugador.TIPO_RIPPLE:
                    escala = 0.4 + 2.2 * (1 - restante);
                    alfa = restante;
                    break;
                default:    // chispa
                    escala = 0.4 + 0.6 * restante;
                    break;
            }

            const lado = Math.max(1, Math.round(this.tamanio[i] * escala * zoom));
            const sprite = this.sprites[i];
            sprite.width = lado;
            sprite.height = lado;
            sprite.alpha = alfa;
            sprite.position.set(
                Math.round(camara.pantallaXDe(this.x[i])) - (lado >> 1),
                Math.round(camara.pantallaYDe(this.y[i])) - (lado >> 1)
            );
        }
    }

    limpiar() {
        this.activa.fill(0);
        for (let i = 0; i < this.max; i++) this.sprites[i].visible = false;
    }

    // --- Internos ---

    _reservar() {
        const i = this.siguiente;
        this.siguiente = (this.siguiente + 1) % this.max;
        this.activa[i] = 1;
        return i;
    }

    _colorear(i, rgb, textura = null) {
        const sprite = this.sprites[i];
        sprite.texture = textura || PIXI.Texture.WHITE;
        sprite.tint = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
        sprite.visible = true;
    }

    // Color del material aclarado (aclarar > 0) u oscurecido (< 0), con una variación al azar de ±variacion.
    _colorSuelo(material, aclarar, variacion) {
        const base = COLORES_MATERIAL[material] || COLORES_MATERIAL[MATERIALES.MURO];
        const azar = (Math.random() * 2 - 1) * variacion;
        const canal = valor => {
            const mezclado = aclarar >= 0 ? valor + (255 - valor) * aclarar : valor * (1 + aclarar);
            return Math.max(0, Math.min(255, Math.round(mezclado + azar)));
        };
        return [canal(base[0]), canal(base[1]), canal(base[2])];
    }
}
