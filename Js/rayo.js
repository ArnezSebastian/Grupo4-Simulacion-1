class Rayo {
    resultado = { hayImpacto: false, x: 0, y: 0, distancia: 0 };

    constructor(escenario, camara, mundoCeldas, regiones, config, alCarbonizar = null) {
        this.camara = camara;
        this.mundo = mundoCeldas;
        this.regiones = regiones;
        this.alcanceCeldas = Math.max(1, Number(config.alcanceCeldas) || 80);
        this.eliminacionesPorSegundo = Math.max(1, Number(config.eliminacionesPorSegundo) || 60);
        this.cooldownMs = 1000 / this.eliminacionesPorSegundo;
        this.celdasDetrasDelImpacto = Math.max(0, Math.floor(Number(config.celdasDetrasDelImpacto) || 0));
        this.durezaRegionMs = Math.max(100, Number(config.durezaRegionMs) || 1600);
        this.decaimientoRegionMultiplicador = Math.max(0, Number(config.decaimientoRegionMultiplicador) || 2);
        this.temperaturaQuemado = Math.max(0, Number(config.temperaturaQuemado) || 650);
        this.radioQuemadoCeldas = Math.max(0, Math.floor(Number(config.radioQuemadoCeldas) || 2));
        this.progresoRegionMs = 0;
        this.claveRegionActual = null;
        this.color = config.color;
        this.colorImpacto = config.colorImpacto;
        this.grosor = config.grosor;
        this.resplandorAlfa = Math.max(0, Math.min(1, Number(config.resplandorAlfa) || 0.42));
        this.resplandorExtraGrosor = Math.max(0, Number(config.resplandorExtraGrosor) || 12);
        this.bloomFuerza = Math.max(0, Number(config.bloomFuerza) || 7);
        this.bloomCalidad = Math.max(1, Math.min(5, Number(config.bloomCalidad) || 3));
        this.cooldownRestanteMs = 0;
        this.tiempoPulsoMs = 0;
        this.hayDisparo = false;
        this.origen = { x: 0, y: 0 };
        this.destino = { x: 0, y: 0 };
        this.activo = false;
        this.alCarbonizar = alCarbonizar;

        this.contenedor = new PIXI.Container();
        this.texturaResplandor = this._crearTexturaRayo("halo");
        this.texturaNucleo = this._crearTexturaRayo("nucleo");
        this.texturaDestello = this._crearTexturaRadial();

        this.resplandor = new PIXI.Sprite(this.texturaResplandor);
        this.nucleo = new PIXI.Sprite(this.texturaNucleo);
        this.destelloOrigen = new PIXI.Sprite(this.texturaDestello);
        this.destelloImpacto = new PIXI.Sprite(this.texturaDestello);
        for (const elemento of [this.resplandor, this.nucleo]) {
            elemento.anchor.set(0.5);
            elemento.blendMode = "add";
        }
        for (const elemento of [this.destelloOrigen, this.destelloImpacto]) {
            elemento.anchor.set(0.5);
            elemento.blendMode = "add";
        }
        let filtroBloom;
        try {
            filtroBloom = new PIXI.BlurFilter({
                strength: this.bloomFuerza,
                quality: this.bloomCalidad
            });
        } catch (error) {
            filtroBloom = new PIXI.BlurFilter();
            if ("strength" in filtroBloom) filtroBloom.strength = this.bloomFuerza;
            if ("quality" in filtroBloom) filtroBloom.quality = this.bloomCalidad;
        }
        this.resplandor.filters = [filtroBloom];

        this.contenedor.addChild(this.resplandor);
        this.contenedor.addChild(this.nucleo);
        this.contenedor.addChild(this.destelloOrigen);
        this.contenedor.addChild(this.destelloImpacto);
        escenario.addChild(this.contenedor);
    }

    reiniciar() {
        this.cooldownRestanteMs = 0;
        this.hayDisparo = false;
        this.progresoRegionMs = 0;
        this.claveRegionActual = null;
        this.resplandor.alpha = 0;
        this.nucleo.alpha = 0;
        this.destelloOrigen.visible = false;
        this.destelloImpacto.visible = false;
        this.contenedor.visible = false;
        this.activo = false;
        if (this.alCarbonizar) this.alCarbonizar(false);
    }

    actualizar(deltaMs, jugador, intencion, mouseX, mouseY) {
        this.cooldownRestanteMs = Math.max(0, this.cooldownRestanteMs - Math.max(0, deltaMs));
        this.tiempoPulsoMs += Math.max(0, deltaMs);
        this.hayDisparo = false;

        if (!intencion.picar || !intencion.mouseValido) {
            this._decaerCargaRegion(deltaMs);
            this.ocultar();
            if (this.alCarbonizar) this.alCarbonizar(false);
            return;
        }
        this.activo = true;

        const dx = mouseX - jugador.centroX;
        const dy = mouseY - jugador.centroY;
        const distanciaMouse = Math.hypot(dx, dy);
        if (distanciaMouse < 0.001) {
            this._decaerCargaRegion(deltaMs);
            this.ocultar();
            if (this.alCarbonizar) this.alCarbonizar(false);
            return;
        }

        const dirX = dx / distanciaMouse;
        const dirY = dy / distanciaMouse;
        jugador.apuntarA(dx, dy);

        const origenX = jugador.centroX;
        const origenY = jugador.centroY;
        const distanciaCanion = 4.2;
        const origenCanionX = origenX + dirX * distanciaCanion;
        const origenCanionY = origenY + dirY * distanciaCanion;
        this.posicionArma = this.posicionArma || { x: 0, y: 0 };
        this.posicionArma.x = origenX + dirX * 2.1;
        this.posicionArma.y = origenY + dirY * 2.1;
        this.direccionArma = this.direccionArma || { x: 1, y: 0 };
        this.direccionArma.x = dirX;
        this.direccionArma.y = dirY;
        const distanciaRayo = Math.max(
            0,
            Math.min(this.alcanceCeldas, distanciaMouse - distanciaCanion)
        );
        const impacto = RayoDDA.lanzar(
            origenCanionX,
            origenCanionY,
            dirX,
            dirY,
            distanciaRayo,
            (x, y, previaX, previaY) => {
                if (x === Math.floor(origenCanionX) && y === Math.floor(origenCanionY)) return false;
                if (!this.mundo.estaDentro(x, y)) return true;
                if (this.regiones.celdaTocaMuro(x, y)) return true;
                return this._esSolido(this.mundo.obtener(x, y));
            }
        );

        const r = this.resultado;
        r.hayImpacto = Boolean(impacto);
        if (impacto) {
            r.x = impacto.x;
            r.y = impacto.y;
            r.distancia = Math.min(distanciaRayo, impacto.distancia);
            this.destino.x = impacto.x + 0.5;
            this.destino.y = impacto.y + 0.5;
            this._calentarAlrededores(impacto.x, impacto.y);
        } else {
            r.x = -1;
            r.y = -1;
            r.distancia = distanciaRayo;
            this.destino.x = origenCanionX + dirX * distanciaRayo;
            this.destino.y = origenCanionY + dirY * distanciaRayo;
            this._decaerCargaRegion(deltaMs);
        }
        this.origen.x = origenCanionX;
        this.origen.y = origenCanionY;

        if (impacto) {
            if (this.regiones.celdaTocaMuro(impacto.x, impacto.y)) {
                this._acumularCargaRegion(impacto.x, impacto.y, deltaMs);
            } else {
                this._decaerCargaRegion(deltaMs);
                if (this.cooldownRestanteMs === 0) {
                    this._eliminarImpacto(impacto.x, impacto.y);
                    for (let i = 1; i <= this.celdasDetrasDelImpacto; i++) {
                        this._eliminarImpacto(
                            Math.floor(impacto.x + 0.5 + dirX * i),
                            Math.floor(impacto.y + 0.5 + dirY * i)
                        );
                    }
                    this.cooldownRestanteMs = this.cooldownMs;
                    this.hayDisparo = true;
                }
            }
        }
        if (this.alCarbonizar) this.alCarbonizar(Boolean(impacto));
    }

    _claveRegionDeMuro(x, y) {
        const claves = [];
        const regionActual = this.regiones.regionEn(x, y);
        const vecinos = [
            [x + 1, y],
            [x - 1, y],
            [x, y + 1],
            [x, y - 1]
        ];
        for (const [vx, vy] of vecinos) {
            if (!this.mundo.estaDentro(vx, vy)) continue;
            if (this.mundo.esPasaje(this.mundo.indiceDe(vx, vy))) continue;
            const regionVecina = this.regiones.regionEn(vx, vy);
            if (regionVecina === regionActual) continue;
            const menor = Math.min(regionActual, regionVecina);
            const mayor = Math.max(regionActual, regionVecina);
            const clave = `${menor}-${mayor}`;
            if (!claves.includes(clave)) claves.push(clave);
        }
        claves.sort();
        return claves.length > 0 ? claves.join("|") : null;
    }

    _acumularCargaRegion(x, y, deltaMs) {
        const clave = this._claveRegionDeMuro(x, y);
        if (clave === null) {
            this._decaerCargaRegion(deltaMs);
            return;
        }

        if (this.claveRegionActual !== clave) {
            this.claveRegionActual = clave;
            this.progresoRegionMs = 0;
        }

        this.progresoRegionMs += Math.max(0, deltaMs);
        if (this.progresoRegionMs < this.durezaRegionMs) return;

        if (this.mundo.abrirPasaje(x, y)) {
            const regionesActivadas = new Set();
            regionesActivadas.add(this.regiones.regionEn(x, y));
            if (x > 0) regionesActivadas.add(this.regiones.regionEn(x - 1, y));
            if (x + 1 < this.mundo.ancho) regionesActivadas.add(this.regiones.regionEn(x + 1, y));
            if (y > 0) regionesActivadas.add(this.regiones.regionEn(x, y - 1));
            if (y + 1 < this.mundo.alto) regionesActivadas.add(this.regiones.regionEn(x, y + 1));
            for (const regionId of regionesActivadas) {
                this.mundo.activarMaterialesDeRegion(regionId);
            }
        }

        this.progresoRegionMs = 0;
        this.claveRegionActual = null;
        this.cooldownRestanteMs = this.cooldownMs;
        this.hayDisparo = true;
    }

    _decaerCargaRegion(deltaMs) {
        if (this.progresoRegionMs <= 0) {
            this.progresoRegionMs = 0;
            this.claveRegionActual = null;
            return;
        }
        this.progresoRegionMs = Math.max(
            0,
            this.progresoRegionMs - Math.max(0, deltaMs) * this.decaimientoRegionMultiplicador
        );
        if (this.progresoRegionMs === 0) this.claveRegionActual = null;
    }

    _calentarAlrededores(x, y) {
        const termico = this.mundo.termico;
        if (termico === null) return;
        const radio = this.radioQuemadoCeldas;
        let marcoModificado = false;

        for (let cy = y - radio; cy <= y + radio; cy++) {
            for (let cx = x - radio; cx <= x + radio; cx++) {
                if (!this.mundo.estaDentro(cx, cy)) continue;
                const dx = cx - x;
                const dy = cy - y;
                if (dx * dx + dy * dy > radio * radio) continue;

                const indice = this.mundo.indiceDe(cx, cy);
                const material = this.mundo.estado[indice];
                if (material === MATERIALES.NADA) continue;

                termico.fijarIndice(indice, this.temperaturaQuemado);
                termico.despertarVecindad(cx, cy);
                marcoModificado = true;
            }
        }

        if (marcoModificado) this.mundo.marcarModificado();
    }

    _eliminarImpacto(x, y) {
        if (!this.mundo.estaDentro(x, y)) return;
        if (this.regiones.celdaTocaMuro(x, y)) {
            return;
        }

        const material = this.mundo.obtener(x, y);
        if (this._esSolido(material)) {
            this.mundo.excavar(x, y);
        }
    }

    _esSolido(material) {
        return material !== MATERIALES.NADA
            && material !== MATERIALES.AGUA
            && material !== MATERIALES.LAVA
            && material !== MATERIALES.VAPOR
            && material !== MATERIALES.BURBUJA_AGUA
            && material !== MATERIALES.BURBUJA_LAVA;
    }

    _crearTexturaRayo(tipo) {
        const ancho = 128;
        const alto = 128;
        const canvas = document.createElement("canvas");
        canvas.width = ancho;
        canvas.height = alto;
        const contexto = canvas.getContext("2d");
        const imagen = contexto.createImageData(ancho, alto);
        const centroY = alto / 2;
        const color = this._colorRgb(tipo === "nucleo" ? this.colorImpacto : this.color);

        for (let y = 0; y < alto; y++) {
            const distanciaY = (y + 0.5 - centroY) / (alto / 2);
            for (let x = 0; x < ancho; x++) {
                const longitud = (x + 0.5) / ancho;
                const inicio = Math.min(1, longitud / 0.035);
                const fin = Math.min(1, (1 - longitud) / 0.055);
                const extremos = inicio * fin;

                let intensidad;
                if (tipo === "nucleo") {
                    intensidad = Math.exp(-distanciaY * distanciaY * 95) * 0.98;
                    intensidad += Math.exp(-distanciaY * distanciaY * 15) * 0.18;
                } else {
                    intensidad = Math.exp(-distanciaY * distanciaY * 6.5) * this.resplandorAlfa;
                    intensidad += Math.exp(-distanciaY * distanciaY * 22) * 0.38;
                }
                intensidad *= extremos;

                const indice = (y * ancho + x) * 4;
                imagen.data[indice] = color.r;
                imagen.data[indice + 1] = color.g;
                imagen.data[indice + 2] = color.b;
                imagen.data[indice + 3] = Math.round(Math.max(0, Math.min(1, intensidad)) * 255);
            }
        }
        contexto.putImageData(imagen, 0, 0);
        const textura = PIXI.Texture.from(canvas);
        textura.source.scaleMode = "linear";
        return textura;
    }

    _crearTexturaRadial() {
        const tamanio = 64;
        const canvas = document.createElement("canvas");
        canvas.width = tamanio;
        canvas.height = tamanio;
        const contexto = canvas.getContext("2d");
        const gradiente = contexto.createRadialGradient(
            tamanio / 2, tamanio / 2, 0,
            tamanio / 2, tamanio / 2, tamanio / 2
        );
        const color = this._colorRgb(this.colorImpacto);
        gradiente.addColorStop(0, `rgba(${color.r}, ${color.g}, ${color.b}, 1)`);
        gradiente.addColorStop(0.12, `rgba(${color.r}, ${color.g}, ${color.b}, 0.92)`);
        gradiente.addColorStop(0.45, `rgba(${color.r}, ${color.g}, ${color.b}, 0.28)`);
        gradiente.addColorStop(1, `rgba(${color.r}, ${color.g}, ${color.b}, 0)`);
        contexto.fillStyle = gradiente;
        contexto.fillRect(0, 0, tamanio, tamanio);
        const textura = PIXI.Texture.from(canvas);
        textura.source.scaleMode = "linear";
        return textura;
    }

    _colorRgb(color) {
        return {
            r: (color >> 16) & 255,
            g: (color >> 8) & 255,
            b: color & 255
        };
    }

    dibujar() {
        if (!this.activo) return;
        this.contenedor.visible = true;

        const origenX = Math.round(this.camara.pantallaXDe(this.origen.x));
        const origenY = Math.round(this.camara.pantallaYDe(this.origen.y));
        const destinoX = Math.round(this.camara.pantallaXDe(this.destino.x));
        const destinoY = Math.round(this.camara.pantallaYDe(this.destino.y));
        const dx = destinoX - origenX;
        const dy = destinoY - origenY;
        const longitud = Math.max(1, Math.hypot(dx, dy));
        const angulo = Math.atan2(dy, dx);
        const centroX = (origenX + destinoX) / 2;
        const centroY = (origenY + destinoY) / 2;
        const grosor = Math.max(1, this.grosor * this.camara.zoom);
        const pulso = 0.88 + Math.sin(this.tiempoPulsoMs * 0.018) * 0.12;

        for (const elemento of [this.resplandor, this.nucleo]) {
            elemento.position.set(centroX, centroY);
            elemento.rotation = angulo;
            elemento.width = longitud;
        }
        this.resplandor.height = grosor * 2 + this.resplandorExtraGrosor;
        this.resplandor.alpha = pulso;
        this.nucleo.height = Math.max(3, grosor * 1.25);
        this.nucleo.alpha = pulso;

        const radioOrigen = Math.max(12, grosor * 5);
        this.destelloOrigen.position.set(origenX, origenY);
        this.destelloOrigen.width = radioOrigen * 2;
        this.destelloOrigen.height = radioOrigen * 2;
        this.destelloOrigen.alpha = 0.55 * pulso;
        this.destelloOrigen.visible = true;

        this.destelloImpacto.position.set(destinoX, destinoY);
        if (this.resultado.hayImpacto) {
            const radioImpacto = Math.max(8, grosor * 3.5);
            this.destelloImpacto.texture = this.texturaDestello;
            this.destelloImpacto.width = radioImpacto * 2;
            this.destelloImpacto.height = radioImpacto * 2;
            this.destelloImpacto.alpha = 0.62 * pulso;
            this.destelloImpacto.visible = true;
        } else {
            this.destelloImpacto.visible = false;
        }
    }

    ocultar() {
        this.hayDisparo = false;
        this.resplandor.alpha = 0;
        this.nucleo.alpha = 0;
        this.destelloOrigen.visible = false;
        this.destelloImpacto.visible = false;
        this.activo = false;
        this.origen.x = 0;
        this.origen.y = 0;
        this.contenedor.visible = false;
    }
}
