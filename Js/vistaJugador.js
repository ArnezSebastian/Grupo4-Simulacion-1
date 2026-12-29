// Dibuja al jugador y el área de picado con PixiJS, ENCIMA del sprite que contiene el mundo.
// La FSM selecciona el clip; esta clase reproduce sus cuadros y resuelve la colocación visual.
class VistaJugador {
    // Resuelve una ruta del proyecto. Se prueba con el documento y, si el navegador embebido (vista previa de un editor, iframe
    // sin origen propio...) trae una base que no sirve para pedir archivos, con la dirección real de la página.
    static _urlRecurso(ruta) {
        for (const base of [document.baseURI, location.href]) {
            try {
                const url = new URL(ruta, base);
                if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "file:") return url;
            } catch (error) {
                // se prueba con la siguiente base
            }
        }
        throw new Error(`No se pudo resolver la ruta "${ruta}" (base del documento: ${document.baseURI}).`);
    }

    // Pide un archivo con algunos reintentos: en servidores de vista previa recién arrancados o con la página recargándose,
    // una primera respuesta fallida no significa que el archivo no esté.
    static async _pedir(url, intentos = 3) {
        let ultimoError = null;
        for (let intento = 1; intento <= intentos; intento++) {
            try {
                const respuesta = await fetch(url);
                if (respuesta.ok) return respuesta;
                ultimoError = new Error(`${respuesta.status} ${respuesta.statusText}`);
                if (respuesta.status < 500 && respuesta.status !== 408 && respuesta.status !== 429) break;   // 404, 403...: reintentar no cambia nada
            } catch (error) {
                ultimoError = error;    // error de red
            }
            if (intento < intentos) await new Promise((resolver) => setTimeout(resolver, 250 * intento));
        }
        throw new Error(`No se pudo cargar ${url.href}: ${ultimoError ? ultimoError.message : "error desconocido"}`);
    }

    // Textura del atlas. PIXI la decodifica con su propio cargador (que usa ImageBitmap y, según el navegador, un worker); si
    // eso falla en algún navegador embebido se vuelve a intentar con un <img> común, que todos saben decodificar.
    static async _cargarTextura(urlImagen) {
        try {
            return await PIXI.Assets.load(urlImagen.href);
        } catch (errorPixi) {
            console.warn("PIXI no pudo cargar la imagen del atlas; se prueba con un <img>.", errorPixi);
            try {
                const imagen = new Image();
                imagen.decoding = "async";
                imagen.src = urlImagen.href;
                await imagen.decode();
                return PIXI.Texture.from(imagen);
            } catch (errorImagen) {
                throw new Error(`No se pudo cargar la imagen del atlas ${urlImagen.href}: ${errorImagen.message} (PIXI: ${errorPixi && errorPixi.message})`);
            }
        }
    }

    static async cargarRecursos() {
        const urlAtlas = VistaJugador._urlRecurso("./Personajes/Nuevo_Minero/jugador_atlas.json");
        const respuesta = await VistaJugador._pedir(urlAtlas);

        const atlas = await respuesta.json();
        if (!atlas.meta || !atlas.meta.image || !atlas.meta.ancla || !atlas.meta.frameSize || !atlas.meta.animaciones) {
            throw new Error("El atlas del jugador no contiene los metadatos requeridos.");
        }

        const urlImagen = new URL(atlas.meta.image, urlAtlas);
        const textura = await VistaJugador._cargarTextura(urlImagen);
        textura.source.scaleMode = "nearest";

        const spritesheet = new PIXI.Spritesheet(textura, atlas);
        await spritesheet.parse();

        for (const nombre in atlas.meta.animaciones) {
            const definicion = atlas.meta.animaciones[nombre];
            const cuadros = spritesheet.animations[nombre];
            if (!cuadros || cuadros.length === 0 || !Number.isFinite(definicion.fps) || definicion.fps <= 0) {
                throw new Error(`La animación "${nombre}" no tiene cuadros o FPS válidos en el atlas.`);
            }
        }

        return {
            spritesheet,
            ancla: atlas.meta.ancla,
            frameSize: atlas.meta.frameSize,
            animaciones: atlas.meta.animaciones
        };
    }

    constructor(escenario, recursos, configFlash = null) {
        this.contenedor = new PIXI.Container();
        this.contenedor.visible = false;
        this.recursos = recursos;
        this.configFlash = configFlash || {
            duracionMs: 140,
            intensidadMaxima: 0.85,
            color: [1, 0.12, 0.12]
        };

        this.cuerpo = new PIXI.Sprite(recursos.spritesheet.animations.idle[0]);
        this.cuerpo.anchor.set(recursos.ancla.x, recursos.ancla.y);

        this._filtroDano = null;
        this.tiempoFlashMs = 0;
        this._callbacksFinFlash = [];

        this.animacionActual = null;
        this.cuadrosAnimacion = null;
        this.fpsAnimacion = 0;
        this.repetirAnimacion = false;
        this.tiempoAnimacionMs = 0;
        this.indiceCuadro = 0;
        this.animacionTerminada = false;

        this.contenedor.addChild(this.cuerpo);
        escenario.addChild(this.contenedor);
    }

    _crearFiltroDano() {
        const color = this.configFlash.color || [1, 1, 1];
        const glProgram = PIXI.GlProgram.from({
            vertex: `
                in vec2 aPosition;
                out vec2 vTextureCoord;
                uniform vec4 uInputSize;
                uniform vec4 uOutputFrame;
                uniform vec4 uOutputTexture;

                vec4 filterVertexPosition(void) {
                    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
                    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
                    position.y = position.y * (2.0 * uOutputTexture.y) - 1.0;
                    return vec4(position, 0.0, 1.0);
                }

                vec2 filterTextureCoord(void) {
                    return aPosition * (uOutputFrame.zw * uInputSize.zw);
                }

                void main(void) {
                    gl_Position = filterVertexPosition();
                    vTextureCoord = filterTextureCoord();
                }
            `,
            fragment: `
                in vec2 vTextureCoord;
                out vec4 finalColor;
                uniform sampler2D uTexture;
                uniform float uIntensidad;
                uniform vec4 uColor;

                void main(void) {
                    vec4 texColor = texture(uTexture, vTextureCoord);
                    vec3 colorDestino = uColor.rgb * texColor.a;
                    vec3 rgbMezclado = mix(texColor.rgb, colorDestino, clamp(uIntensidad, 0.0, 1.0));
                    finalColor = vec4(rgbMezclado, texColor.a);
                }
            `
        });

        const gpuProgram = PIXI.GpuProgram.from({
            vertex: {
                source: `
                    struct Uniforms {
                        uInputSize: vec4<f32>,
                        uOutputFrame: vec4<f32>,
                        uOutputTexture: vec4<f32>,
                    };
                    @group(0) @binding(0) var<uniform> uniforms: Uniforms;
                    struct VertexOutput {
                        @builtin(position) position: vec4<f32>,
                        @location(0) uv: vec2<f32>,
                    };
                    @vertex
                    fn main(@location(0) aPosition: vec2<f32>) -> VertexOutput {
                        var out: VertexOutput;
                        let pos = aPosition * uniforms.uOutputFrame.zw + uniforms.uOutputFrame.xy;
                        out.position = vec4<f32>(
                            pos.x * (2.0 / uniforms.uOutputTexture.x) - 1.0,
                            pos.y * (2.0 * uniforms.uOutputTexture.y) - 1.0,
                            0.0,
                            1.0
                        );
                        out.uv = aPosition * (uniforms.uOutputFrame.zw * uniforms.uInputSize.zw);
                        return out;
                    }
                `,
                entryPoint: "main"
            },
            fragment: {
                source: `
                    struct Uniforms {
                        uColor: vec4<f32>,
                        uIntensidad: f32,
                    };
                    @group(0) @binding(1) var<uniform> flashUniforms: Uniforms;
                    @group(1) @binding(0) var uTexture: texture_2d<f32>;
                    @group(1) @binding(1) var uSampler: sampler;

                    @fragment
                    fn main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
                        let texColor = textureSample(uTexture, uSampler, uv);
                        let destino = flashUniforms.uColor.rgb * texColor.a;
                        let intensidad = clamp(flashUniforms.uIntensidad, 0.0, 1.0);
                        let rgb = mix(texColor.rgb, destino, intensidad);
                        return vec4<f32>(rgb, texColor.a);
                    }
                `,
                entryPoint: "main"
            }
        });

        return new PIXI.Filter({
            glProgram,
            gpuProgram,
            resources: {
                flashUniforms: {
                    uColor: { value: new Float32Array([color[0], color[1], color[2], 1]), type: "vec4<f32>" },
                    uIntensidad: { value: 0, type: "f32" }
                }
            }
        });
    }

    _obtenerFiltroDano() {
        if (!this._filtroDano) {
            this._filtroDano = this._crearFiltroDano();
        }
        return this._filtroDano;
    }

    _setIntensidadFlash(valor) {
        const uniforms = this._filtroDano?.resources?.flashUniforms?.uniforms;
        if (uniforms) {
            uniforms.uIntensidad = Math.max(0, Math.min(1, valor));
        }
    }

    activarDestelloDano(alTerminar = null) {
        const duracion = Math.max(1, Number(this.configFlash.duracionMs) || 140);
        const maxima = Math.max(0, Math.min(1, Number(this.configFlash.intensidadMaxima) || 0.85));
        this.cuerpo.filters = [this._obtenerFiltroDano()];
        this.tiempoFlashMs = duracion;
        this._setIntensidadFlash(maxima);
        if (typeof alTerminar === "function") {
            this._callbacksFinFlash.push(alTerminar);
        }
    }

    _resolverCallbacksFlash() {
        if (this._callbacksFinFlash.length === 0) return;
        const pendientes = this._callbacksFinFlash.splice(0);
        for (const cb of pendientes) {
            try { cb(); } catch (error) { console.error(error); }
        }
    }

    limpiarEfectos(dispararPendientes = false) {
        this.tiempoFlashMs = 0;
        this._setIntensidadFlash(0);
        this.cuerpo.filters = null;
        if (dispararPendientes) {
            this._resolverCallbacksFlash();
        } else {
            this._callbacksFinFlash.length = 0;
        }
    }

    actualizarEfectos(deltaMs) {
        if (this.tiempoFlashMs <= 0) return;

        this.tiempoFlashMs = Math.max(0, this.tiempoFlashMs - Math.max(0, deltaMs));
        const duracion = Math.max(1, Number(this.configFlash.duracionMs) || 140);
        const maxima = Math.max(0, Math.min(1, Number(this.configFlash.intensidadMaxima) || 0.85));
        const proporcion = this.tiempoFlashMs / duracion;
        this._setIntensidadFlash(maxima * proporcion);

        if (this.tiempoFlashMs === 0) {
            this._setIntensidadFlash(0);
            this.cuerpo.filters = null;
            this._resolverCallbacksFlash();
        }
    }

    mostrar() {
        this.limpiarEfectos(false);
        this.contenedor.visible = true;
    }
    ocultar() {
        this.contenedor.visible = false;
        this.limpiarEfectos(true);
    }

    reproducirAnimacion(nombre, reiniciar = false) {
        if (nombre === this.animacionActual && !reiniciar) return;

        const cuadros = this.recursos.spritesheet.animations[nombre];
        const definicion = this.recursos.animaciones[nombre];
        if (!cuadros || !definicion) {
            throw new Error(`No existe la animación "${nombre}" en el atlas del jugador.`);
        }

        this.animacionActual = nombre;
        this.cuadrosAnimacion = cuadros;
        this.fpsAnimacion = definicion.fps;
        this.repetirAnimacion = definicion.bucle;
        this.tiempoAnimacionMs = 0;
        this.indiceCuadro = 0;
        this.animacionTerminada = false;
        this.cuerpo.texture = cuadros[0];
    }

    // Deja la animación detenida en un cuadro (el primero por defecto). Cuenta como terminada: actualizarAnimacion no la avanza.
    fijarCuadro(nombre, indice = 0) {
        const cuadros = this.recursos.spritesheet.animations[nombre];
        const definicion = this.recursos.animaciones[nombre];
        if (!cuadros || !definicion) {
            throw new Error(`No existe la animación "${nombre}" en el atlas del jugador.`);
        }

        this.animacionActual = nombre;
        this.cuadrosAnimacion = cuadros;
        this.fpsAnimacion = definicion.fps;
        this.repetirAnimacion = false;
        this.tiempoAnimacionMs = 0;
        this.indiceCuadro = Math.max(0, Math.min(cuadros.length - 1, indice));
        this.animacionTerminada = true;
        this.cuerpo.texture = cuadros[this.indiceCuadro];
    }

    duracionCicloAnimacionSeg(nombre = this.animacionActual) {
        const cuadros = nombre
            ? this.recursos.spritesheet.animations[nombre]
            : this.cuadrosAnimacion;
        const definicion = nombre ? this.recursos.animaciones[nombre] : null;
        const fps = definicion ? definicion.fps : this.fpsAnimacion;
        if (!cuadros || fps <= 0) {
            throw new Error("No hay una animación activa para calcular su duración.");
        }
        return cuadros.length / fps;
    }

    actualizarAnimacion(deltaMs) {
        if (this.animacionTerminada || !this.cuadrosAnimacion) return;

        this.tiempoAnimacionMs += Math.max(0, deltaMs);
        const duracionCuadroMs = 1000 / this.fpsAnimacion;
        let indice = Math.floor(this.tiempoAnimacionMs / duracionCuadroMs);

        if (this.repetirAnimacion) {
            indice %= this.cuadrosAnimacion.length;
        } else if (indice >= this.cuadrosAnimacion.length) {
            indice = this.cuadrosAnimacion.length - 1;
            this.animacionTerminada = true;
        }

        if (indice !== this.indiceCuadro) {
            this.indiceCuadro = indice;
            this.cuerpo.texture = this.cuadrosAnimacion[indice];
        }
    }

    actualizar(jugador, camara, objetivo) {
        const zoom = camara.zoom;
        const direccion = jugador.orientacion < 0 ? -1 : 1;

        this.cuerpo.position.set(
            Math.round(camara.pantallaXDe(jugador.centroX)),
            Math.round(camara.pantallaYDe(jugador.y + jugador.alto))
        );
        this.cuerpo.scale.set(direccion * zoom, zoom);

    }
}
