// Interfaz (HUD): muestra el estado del simulador en el DOM y dibuja el minimapa.
// Sólo LEE datos que le pasa el simulador; no modifica la simulación (salvo pedir centrar la cámara desde el minimapa).
class HUD {
    // clave del snapshot -> id del elemento HTML donde se escribe
    static IDS_TEXTO = {
        voronoi: "hud-voronoi",
        composicion: "hud-composicion",
        frame: "hud-frame",
        posicion: "hud-pos",
        material: "text-actual-mat",
        modo: "hud-modo",
        zoom: "hud-zoom",
        seed: "hud-seed",
        camara: "hud-camara",
        vista: "hud-vista",
        puntos: "text-cant-points",
        celdas: "hud-celdas",
        fisica: "hud-fisica",
        simulacion: "hud-simulacion",
        termica: "hud-termica",
        bloquesTermicos: "hud-bloques-termicos",
        temperaturaJugador: "hud-temp-jugador",
        dormidos: "hud-dormidos",
        cambiosDeFase: "hud-fases",
        bloques: "hud-bloques",
        jugador: "hud-jugador",
        framePromedio: "hud-frame-promedio",
        frameP95: "hud-frame-p95",
        framesLentos: "hud-frames-lentos",
        inicializacion: "hud-inicializacion",
        celdasInicializadas: "hud-celdas-inicializadas",
        celdasVisitadas: "hud-celdas-visitadas",
        celdasActivas: "hud-celdas-activas",
        movimientos: "hud-movimientos",
        tendenciaCola: "hud-tendencia-cola",
        subidaTextura: "hud-subida-textura",
        framesRedibujados: "hud-frames-redibujados",
        ultimoRedibujado: "hud-ultimo-redibujado"
    };

    constructor(config, camara, mundoVoronoi, alClickearMinimapa, alCambiarObjeto = null) {
        this.config = config;
        this.camara = camara;
        this.mundoVoronoi = mundoVoronoi;
        this.alCambiarObjeto = alCambiarObjeto;
        this.intervaloMs = config.hud.intervaloMs;

        this.ultimaActualizacion = 0;
        this.cache = {};                        // último texto escrito: evita tocar el DOM si no cambió
        this.versionCamaraDibujada = -1;
        this.versionPuntosDibujada = -1;
        this.jugadorDibujado = "";              // posición del jugador en el minimapa (en píxeles del minimapa)
        this.historialCola = [];

        this._enlazarElementos();
        this._escribirDatosEstaticos();
        this._registrarClickEnMinimapa(alClickearMinimapa);
        this._registrarTecladoEstado();
        this.detalleEstado.addEventListener("toggle", () => {
            if (this.detalleEstado.open) this.ultimaActualizacion = -Infinity;
        });
    }

    // Se llama en cada frame, pero sólo trabaja cada `intervaloMs`.
    actualizarSiCorresponde(obtenerSnapshot, ahoraMs) {
        if (ahoraMs - this.ultimaActualizacion < this.intervaloMs) return;
        this.ultimaActualizacion = ahoraMs;

        const s = obtenerSnapshot();
        if (this.detalleEstado.open) this._actualizarTextos(s);
        this._actualizarControles(s);
        this._actualizarMinimapa(s);
    }

    // --- Enlaces al DOM ---

    _enlazarElementos() {
        this.elementos = {};
        for (const clave in HUD.IDS_TEXTO) this.elementos[clave] = document.getElementById(HUD.IDS_TEXTO[clave]);

        this.sliderZoom = document.getElementById("zoom-slider");
        this.textoValorZoom = document.getElementById("valor-zoom");
        this.ultimoPorcentajeEstamina = -1;
        this.ultimoPorcentajeSalud = -1;
        this.ultimoPorcentajeOxigeno = -1;
        this._crearIndicadoresSupervivencia();
        this.btnBorrador = document.getElementById("delete-points-mode");
        this.visor = document.getElementById("lienzo");
        this.panelEstado = document.querySelector(".estado-juego");
        this.detalleEstado = document.querySelector(".estado-juego details");
        this.minimapa = document.getElementById("minimapa");
        this.ctxMinimapa = this.minimapa.getContext("2d");
    }

    _crearIndicadoresSupervivencia() {
        const crearElemento = (etiqueta, clase) => {
            const elemento = document.createElement(etiqueta);
            elemento.className = clase;
            return elemento;
        };
        const crearMedidor = (id, nombre, clase, rellenoClase, maximo) => {
            const medidor = crearElemento("div", `hud-medidor ${clase}`);
            medidor.id = id;
            medidor.setAttribute("role", "progressbar");
            medidor.setAttribute("aria-label", nombre);
            medidor.setAttribute("aria-valuemin", "0");
            medidor.setAttribute("aria-valuemax", String(maximo));
            medidor.setAttribute("aria-valuenow", String(maximo));

            const relleno = crearElemento("div", `hud-medidor-relleno ${rellenoClase}`);
            medidor.appendChild(relleno);
            return { medidor, relleno };
        };

        const grupo = crearElemento("div", "hud-supervivencia solo-juego");
        grupo.setAttribute("aria-label", "Estado de supervivencia");

        const salud = crearMedidor(
            "hud-salud",
            "Salud",
            "hud-salud",
            "hud-salud-relleno",
            this.config.jugador.supervivencia.saludMaxima
        );
        for (let segmento = 1; segmento < 5; segmento++) {
            const separador = crearElemento("span", "hud-salud-separador");
            separador.style.left = `${segmento * 20}%`;
            separador.style.transform = "translateX(-1px)";
            salud.medidor.appendChild(separador);
        }
        grupo.appendChild(salud.medidor);

        const filaOxigeno = crearElemento("div", "hud-oxigeno-fila");
        const pulmones = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        pulmones.setAttribute("viewBox", "0 0 16 16");
        pulmones.setAttribute("aria-hidden", "true");
        pulmones.classList.add("hud-oxigeno-icono");
        const bloquesPulmones = [
            [7, 1, 2, 5], [5, 5, 2, 2], [3, 7, 3, 5], [4, 12, 3, 2], [6, 10, 2, 2],
            [9, 5, 2, 2], [10, 7, 3, 5], [9, 12, 3, 2], [8, 10, 2, 2]
        ];
        const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
        const clip = document.createElementNS("http://www.w3.org/2000/svg", "clipPath");
        clip.id = "hud-pulmones-recorte";
        clip.setAttribute("clipPathUnits", "userSpaceOnUse");
        defs.appendChild(clip);
        pulmones.appendChild(defs);
        for (const [x, y, ancho, alto] of bloquesPulmones) {
            const base = document.createElementNS("http://www.w3.org/2000/svg", "rect");
            base.setAttribute("x", String(x));
            base.setAttribute("y", String(y));
            base.setAttribute("width", String(ancho));
            base.setAttribute("height", String(alto));
            base.setAttribute("fill", "#243b52");
            pulmones.appendChild(base);

            const forma = document.createElementNS("http://www.w3.org/2000/svg", "rect");
            forma.setAttribute("x", String(x));
            forma.setAttribute("y", String(y));
            forma.setAttribute("width", String(ancho));
            forma.setAttribute("height", String(alto));
            clip.appendChild(forma);
        }
        const rellenoPulmones = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        rellenoPulmones.setAttribute("width", "16");
        rellenoPulmones.setAttribute("height", "16");
        rellenoPulmones.setAttribute("fill", "#77e7ff");
        rellenoPulmones.setAttribute("clip-path", "url(#hud-pulmones-recorte)");
        pulmones.appendChild(rellenoPulmones);
        filaOxigeno.appendChild(pulmones);

        const oxigeno = crearMedidor(
            "hud-oxigeno",
            "Oxígeno",
            "hud-oxigeno",
            "hud-oxigeno-relleno",
            this.config.jugador.supervivencia.oxigenoMaximo
        );
        filaOxigeno.appendChild(oxigeno.medidor);
        grupo.appendChild(filaOxigeno);

        const estamina = crearMedidor(
            "hud-estamina",
            "Estamina",
            "hud-estamina",
            "hud-estamina-relleno",
            this.config.jugador.estamina.maxima
        );
        grupo.appendChild(estamina.medidor);

        const contenedorHud = document.querySelector(".hud-inferior");
        contenedorHud.appendChild(grupo);

        const selectorEquipo = crearElemento("div", "selector-equipos solo-juego");
        selectorEquipo.setAttribute("aria-label", "Objeto equipado");
        selectorEquipo.innerHTML = `
            <div class="ranura-equipo activo" data-objeto="pico" title="Pico (1)">
                <span class="tecla-equipada">1</span>
                <span class="icono-equipado icono-pico" aria-hidden="true"></span>
            </div>
            <div class="ranura-equipo" data-objeto="rayo" title="Rayo (2)">
                <span class="tecla-equipada">2</span>
                <span class="icono-equipado icono-rayo" aria-hidden="true"></span>
            </div>
        `;
        contenedorHud.appendChild(selectorEquipo);
        this.selectorEquipo = selectorEquipo;
        for (const ranura of selectorEquipo.querySelectorAll(".ranura-equipo")) {
            ranura.addEventListener("click", () => {
                if (typeof this.alCambiarObjeto === "function") {
                    this.alCambiarObjeto(ranura.dataset.objeto);
                }
            });
        }
        this.actualizarEquipo("pico");

        this.barraSalud = salud.medidor;
        this.rellenoSalud = salud.relleno;
        this.barraOxigeno = oxigeno.medidor;
        this.rellenoOxigeno = oxigeno.relleno;
        this.rellenoIconoOxigeno = rellenoPulmones;
        this.barraEstamina = estamina.medidor;
        this.rellenoEstamina = estamina.relleno;
    }

    actualizarEquipo(nombre) {
        if (!this.selectorEquipo) return;
        for (const ranura of this.selectorEquipo.querySelectorAll(".ranura-equipo")) {
            ranura.classList.toggle("activo", ranura.dataset.objeto === nombre);
        }
        this.selectorEquipo.dataset.equipado = nombre;
    }

    _registrarTecladoEstado() {
        this.panelEstado.addEventListener("keydown", (evento) => {
            const panel = this.panelEstado;
            const paso = evento.key === "PageDown" || evento.key === "PageUp"
                ? Math.max(40, panel.clientHeight * 0.8)
                : 40;
            let destino;

            switch (evento.key) {
                case "ArrowDown":
                case "PageDown":
                    destino = panel.scrollTop + paso;
                    break;
                case "ArrowUp":
                case "PageUp":
                    destino = panel.scrollTop - paso;
                    break;
                case "Home":
                    destino = 0;
                    break;
                case "End":
                    destino = panel.scrollHeight;
                    break;
                default:
                    return;
            }

            evento.preventDefault();
            panel.scrollTop = destino;
        });
    }

    _escribirDatosEstaticos() {
        const c = this.config;
        this._escribirPorId("hud-mundo-titulo", `${c.mundo.ancho}×${c.mundo.alto}`);
        this._escribirPorId("hud-mundo", `${c.mundo.ancho} × ${c.mundo.alto} celdas`);
        this._escribirPorId("hud-dist-min", c.puntos.distMinima);
        this.mostrarTamanioVista();

        this.sliderZoom.max = Camara.NIVELES_ZOOM.length - 1;
    }

    // El simulador lo llama cuando la ventana cambia de tamaño.
    mostrarTamanioVista() {
        this._escribirPorId("hud-vista-titulo", `${this.camara.vistaAncho}×${this.camara.vistaAlto} px${this.camara.escalaPantalla > 1 ? ` (×${this.camara.escalaPantalla} en pantalla)` : ""}`);
    }

    // Ajusta el slider de zoom al rango que permite la cámara (en juego sólo ×4 a ×8).
    configurarRangoZoom() {
        this.sliderZoom.min = this.camara.indiceZoomMin;
        this.sliderZoom.max = this.camara.indiceZoomMax;
    }

    _escribirPorId(id, texto) {
        const el = document.getElementById(id);
        if (el) el.textContent = texto;
    }

    _registrarClickEnMinimapa(callback) {
        this.minimapa.addEventListener("click", (e) => {
            if (document.body.dataset.modo === MODOS.JUEGO) return;
            const rect = this.minimapa.getBoundingClientRect();
            const mundoX = (e.clientX - rect.left) / rect.width * this.config.mundo.ancho;
            const mundoY = (e.clientY - rect.top) / rect.height * this.config.mundo.alto;
            callback(mundoX, mundoY);
        });
    }

    // --- Actualización ---

    _escribir(clave, texto) {
        if (this.cache[clave] === texto) return;
        this.cache[clave] = texto;
        this.elementos[clave].textContent = texto;
    }

    _actualizarTextos(s) {
        const hayMuestras = s.muestrasFrame > 0;
        this._escribir("voronoi", hayMuestras ? `${s.voronoiMs.toFixed(2)} ms/frame` : "Midiendo…");
        this._escribir("composicion", hayMuestras ? `${s.composicionMs.toFixed(2)} ms/frame` : "Midiendo…");
        this._escribir(
            "frame",
            hayMuestras ? `${s.frameMs.toFixed(1)} / ${s.frameP95TickerMs.toFixed(1)} ms` : "Midiendo…"
        );

        this._escribir("camara", `${Math.round(s.camX)}, ${Math.round(s.camY)}`);
        this._escribir("vista", `${Math.round(s.anchoVisible)} × ${Math.round(s.altoVisible)} celdas`);

        this._escribir("puntos", `${s.puntosUsados} / ${s.puntosMax}`);
        this._escribir("celdas", String(s.celdasOcupadas));

        // Medición de rendimiento: la física sólo existe mientras se juega.
        this._escribir(
            "fisica",
            s.fisicaMs === null ? "—" : hayMuestras ? `${s.fisicaMs.toFixed(3)} ms/frame` : "Midiendo…"
        );
        this._escribir("simulacion", hayMuestras ? `${s.simulacionMs.toFixed(2)} ms/frame` : "Midiendo…");
        // Los valores del benchmark tienen que ser cortos: la columna de valores es `auto` y, si se ensancha, deja sin lugar a las etiquetas.
        this._escribir("bloques", `${s.bloquesProcesados} (+${s.bloquesEnCola} en cola)`);
        this._escribir("termica", hayMuestras ? `${s.termicaMs.toFixed(2)} ms/frame` : "Midiendo…");
        this._escribir("bloquesTermicos", `${s.bloquesTermicos} (+${s.bloquesTermicosEnCola} en cola)`);
        this._escribir("dormidos", `${s.bloquesDormidos} / ${s.bloquesTermicosDormidos}`);
        this._escribir("cambiosDeFase", `${s.cambiosDeFase}`);
        this._escribir("jugador", s.jugadorX === null ? "—" : `${Math.round(s.jugadorX)}, ${Math.round(s.jugadorY)}`);
        this._escribir("framePromedio", hayMuestras ? `${s.framePromedioMs.toFixed(2)} ms` : "Midiendo…");
        this._escribir("frameP95", hayMuestras ? `${s.frameP95Ms.toFixed(2)} ms` : "Midiendo…");
        this._escribir(
            "framesLentos",
            hayMuestras ? `${s.framesSobrePresupuesto} / ${s.muestrasFrame}` : "Midiendo…"
        );
        this._escribir(
            "inicializacion",
            hayMuestras ? `${s.inicializacionMs.toFixed(2)} ms/frame` : "Midiendo…"
        );
        this._escribir("celdasInicializadas", String(s.celdasInicializadas));
        this._escribir("celdasVisitadas", String(s.celdasVisitadas));
        this._escribir("celdasActivas", String(s.celdasActivas));
        this._escribir("movimientos", String(s.movimientos));
        this._escribir("tendenciaCola", this._tendenciaCola(s.bloquesEnCola));
        this._escribir(
            "subidaTextura",
            hayMuestras ? `${s.subidaTexturaMs.toFixed(2)} ms/frame` : "Midiendo…"
        );
        this._escribir(
            "framesRedibujados",
            hayMuestras ? `${s.framesRedibujados} / ${s.muestrasFrame}` : "Midiendo…"
        );
        this._escribir(
            "ultimoRedibujado",
            s.ultimoRedibujadoHaceMs === null ? "—" : `${(s.ultimoRedibujadoHaceMs / 1000).toFixed(1)} s`
        );
    }

    _tendenciaCola(bloquesEnCola) {
        const ahora = performance.now();
        const historial = this.historialCola;
        historial.push({ ahora, bloques: bloquesEnCola });
        while (historial.length > 1 && historial[1].ahora <= ahora - 2000) historial.shift();
        if (historial.length < 2 || ahora - historial[0].ahora < 1000) return "Midiendo…";

        const primero = historial[0];
        const bloquesPorSegundo = (bloquesEnCola - primero.bloques) * 1000 / (ahora - primero.ahora);
        if (Math.abs(bloquesPorSegundo) < 0.5) return "Estable";
        const direccion = bloquesPorSegundo > 0 ? "creciendo" : "vaciándose";
        return `${bloquesPorSegundo > 0 ? "+" : ""}${bloquesPorSegundo.toFixed(1)} bloques/s (${direccion})`;
    }

    // "aire · área de lava · 212 °C": en qué material está el jugador, en qué región y a cuánto calor.
    _textoTemperaturaJugador(lectura) {
        if (lectura === null) return "—";
        const nombre = (id) => (id === MATERIALES.NADA ? "aire" : NOMBRES_MATERIAL[id]);
        const area = lectura.area === null ? "" : ` · área de ${nombre(lectura.area)}`;
        return `${nombre(lectura.material)}${area} · ${Math.round(lectura.temperatura)} °C`;
    }

    // Refleja en la interfaz los estados que también pueden cambiar con atajos o la rueda del mouse.
    _actualizarControles(s) {
        this.sliderZoom.value = s.indiceZoom;
        this.textoValorZoom.textContent = `×${s.zoom}`;
        this._escribir("posicion", s.mundoX === null ? "—" : `${s.mundoX}, ${s.mundoY}`);
        this._escribir("material", s.temperaturaMouse === null
            ? s.materialNombre
            : `${s.materialNombre} · ${Math.round(s.temperaturaMouse)} °C`);
        this._escribir("modo", s.modo === MODOS.JUEGO ? "Juego" : s.borrador ? "Borrar" : "Dibujar");
        this._escribir("temperaturaJugador", this._textoTemperaturaJugador(s.jugadorTermico));
        this._escribir("zoom", `×${s.zoom}`);
        this._escribir("seed", String(s.seed));
        this._escribirPorId("seed-editor", String(s.seed));
        this._actualizarEstamina(s.estamina);
        this._actualizarSupervivencia(s.salud, s.oxigeno);

        this._marcarBoton(this.btnBorrador, s.borrador);
        this.visor.dataset.modo = s.modo === MODOS.JUEGO ? "juego" : s.borrador ? "borrar" : "dibujar";
        this.actualizarModo(s.modo);
    }

    _actualizarEstamina(estamina) {
        if (estamina === null) return;
        const maxima = this.config.jugador.estamina.maxima;
        const porcentaje = Math.max(0, Math.min(100, estamina / maxima * 100));
        if (porcentaje === this.ultimoPorcentajeEstamina) return;

        this.ultimoPorcentajeEstamina = porcentaje;
        this.rellenoEstamina.style.width = `${porcentaje}%`;
        this.barraEstamina.setAttribute("aria-valuenow", String(Math.round(estamina)));
    }

    _actualizarSupervivencia(salud, oxigeno) {
        if (salud !== null) {
            const porcentajeSalud = Math.max(
                0,
                Math.min(100, salud / this.config.jugador.supervivencia.saludMaxima * 100)
            );
            if (porcentajeSalud !== this.ultimoPorcentajeSalud) {
                this.ultimoPorcentajeSalud = porcentajeSalud;
                this.rellenoSalud.style.width = `${porcentajeSalud}%`;
                this.barraSalud.setAttribute("aria-valuenow", String(Math.round(salud)));
            }
        }

        if (oxigeno !== null) {
            const porcentajeOxigeno = Math.max(
                0,
                Math.min(100, oxigeno / this.config.jugador.supervivencia.oxigenoMaximo * 100)
            );
            if (porcentajeOxigeno !== this.ultimoPorcentajeOxigeno) {
                this.ultimoPorcentajeOxigeno = porcentajeOxigeno;
                this.rellenoOxigeno.style.width = `${porcentajeOxigeno}%`;
                this.barraOxigeno.setAttribute("aria-valuenow", String(Math.round(oxigeno)));
                this.rellenoIconoOxigeno.setAttribute("y", String(16 - porcentajeOxigeno * 0.16));
                this.rellenoIconoOxigeno.setAttribute("height", String(porcentajeOxigeno * 0.16));
            }
        }
    }

    actualizarModo(modo) {
        this.minimapa.dataset.modo = modo;
        this.minimapa.title = modo === MODOS.JUEGO
            ? "Minimapa"
            : "Minimapa: click para mover la cámara";
        this.minimapa.style.cursor = modo === MODOS.JUEGO ? "default" : "pointer";
    }

    _marcarBoton(boton, activo) {
        boton.setAttribute("aria-pressed", String(activo));
        boton.classList.toggle("activo", activo);
    }

    // --- Minimapa (sólo semillas y rectángulo de la cámara: barato, no re-calcula el Voronoi) ---

    _actualizarMinimapa(s) {
        const w = this.minimapa.width, h = this.minimapa.height;
        const ex = w / this.config.mundo.ancho;
        const ey = h / this.config.mundo.alto;

        const jugador = s.jugadorX === null ? "" : `${Math.round(s.jugadorX * ex)},${Math.round(s.jugadorY * ey)}`;
        if (s.versionCamara === this.versionCamaraDibujada && s.versionPuntos === this.versionPuntosDibujada
            && jugador === this.jugadorDibujado) return;
        this.versionCamaraDibujada = s.versionCamara;
        this.versionPuntosDibujada = s.versionPuntos;
        this.jugadorDibujado = jugador;

        const ctx = this.ctxMinimapa;

        ctx.fillStyle = "#0b0b10";
        ctx.fillRect(0, 0, w, h);

        for (const p of this.mundoVoronoi.puntos) {
            ctx.fillStyle = `rgb(${p.color[0]},${p.color[1]},${p.color[2]})`;
            ctx.fillRect(p.x * ex - 1, p.y * ey - 1, 3, 3);
        }

        if (s.jugadorX !== null) {
            ctx.fillStyle = "#ffd23f";
            ctx.fillRect(s.jugadorX * ex - 2, s.jugadorY * ey - 2, 4, 4);
        }

        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1;
        ctx.strokeRect(this.camara.x * ex + 0.5, this.camara.y * ey + 0.5, this.camara.anchoVisible * ex, this.camara.altoVisible * ey);
    }
}
