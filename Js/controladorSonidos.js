// Conecta el audio con la aplicación: decide QUÉ suena en cada situación.
//   - Eventos del juego y del editor (los llama el simulador): saltar, picar, crear y borrar puntos.
//   - Interfaz: click en cualquier botón. Cada botón puede elegir su efecto con data-sonido="id" o apagarlo con
//     data-sonido="ninguno".
//   - Silencio: las casillas con el atributo data-control-sonido y la tecla M.
// El juego (física, excavador, sesión) no conoce esta clase: sólo recibe callbacks.
class ControladorSonidos {
    constructor(servicioAudio, config) {
        this.servicio = servicioAudio;
        this.sonidoEnBotones = config.sonidoEnBotones;
        this.audioEntorno = new AudioEntorno(servicioAudio, config);
        this.casillas = [];
        this.conectado = false;
        this.escena = "inicio";
        this.pausado = false;
        this.materialActual = null;
        this.rayoContinuo = null;
        this.rayoCarbonizacion = null;
    }

    establecerEscenaAudio(escena, pausado = false) {
        this.escena = escena;
        this.pausado = pausado;
        this.audioEntorno.establecerEscena(escena, pausado);
        this._actualizarEco();
    }

    actualizarMaterialAmbiental(material) {
        this.materialActual = material;
        this.audioEntorno.actualizarMaterial(material);
        this._actualizarEco();
    }

    get necesitaMaterialAmbiental() {
        return this.audioEntorno.necesitaMaterialAmbiental;
    }

    _actualizarEco() {
        const enCuevaActiva = this.escena === MODOS.JUEGO
            && !this.pausado
            && this.materialActual === MATERIALES.PIEDRA;
        this.servicio.establecerEco(enCuevaActiva);
    }

    // Registra los listeners de la página. Es aparte del constructor para poder crear el controlador sin tocar el DOM.
    conectarDOM(documento = document, ventana = window) {
        if (this.conectado) return;
        this.conectado = true;

        this._registrarDesbloqueo(documento);
        this._registrarSonidoDeBotones(documento);
        this._registrarControlDeSilencio(documento, ventana);
    }

    // --- Eventos de la aplicación ---

    alSaltar() { this.servicio.reproducir("salto"); }
    alPicarSolido() { this.servicio.reproducir("picar"); }
    alDano() { this.servicio.reproducir("dano"); }
    alBracear() { this.servicio.reproducir("braceo"); }
    alRayoCarbonizar(activo) {
        if (activo) {
            if (this.rayoCarbonizacion) return;
            const contexto = this.servicio.contexto;
            if (!contexto || contexto.state !== "running") return;
            const canal = this.servicio.crearCanalMaestro();
            if (!canal) return;

            const inicio = contexto.currentTime;
            const ganancia = contexto.createGain();
            ganancia.gain.setValueAtTime(0.0001, inicio);
            ganancia.gain.exponentialRampToValueAtTime(0.065, inicio + 0.08);
            canal.gain.value = 1;
            ganancia.connect(canal);

            const ruido = contexto.createBufferSource();
            ruido.buffer = this._crearRuidoCarbonizacion(contexto);
            ruido.loop = true;
            const filtroRuido = contexto.createBiquadFilter();
            filtroRuido.type = "lowpass";
            filtroRuido.frequency.value = 950;
            filtroRuido.Q.value = 0.55;
            const gananciaRuido = contexto.createGain();
            gananciaRuido.gain.value = 0.24;
            ruido.connect(filtroRuido);
            filtroRuido.connect(gananciaRuido);
            gananciaRuido.connect(ganancia);
            ruido.start(inicio);

            const grave = contexto.createOscillator();
            grave.type = "sawtooth";
            grave.frequency.value = 43;
            const filtroGrave = contexto.createBiquadFilter();
            filtroGrave.type = "lowpass";
            filtroGrave.frequency.value = 210;
            filtroGrave.Q.value = 0.7;
            const gananciaGrave = contexto.createGain();
            gananciaGrave.gain.value = 0.045;
            grave.connect(filtroGrave);
            filtroGrave.connect(gananciaGrave);
            gananciaGrave.connect(ganancia);
            grave.start(inicio);

            const lfo = contexto.createOscillator();
            const gananciaLfo = contexto.createGain();
            lfo.frequency.value = 6.2;
            gananciaLfo.gain.value = 0.012;
            lfo.connect(gananciaLfo);
            gananciaLfo.connect(ganancia.gain);
            lfo.start(inicio);

            this.rayoCarbonizacion = {
                canal,
                ganancia,
                fuentes: [ruido, grave, lfo],
                nodos: [filtroRuido, gananciaRuido, filtroGrave, gananciaGrave, gananciaLfo]
            };
            return;
        }

        const pista = this.rayoCarbonizacion;
        if (!pista) return;
        this.rayoCarbonizacion = null;
        const contexto = this.servicio.contexto;
        if (!contexto || contexto.state === "closed") return;
        const fin = contexto.currentTime + 0.12;
        pista.ganancia.gain.cancelScheduledValues(contexto.currentTime);
        pista.ganancia.gain.setTargetAtTime(0.0001, contexto.currentTime, 0.028);
        for (const fuente of pista.fuentes) {
            try { fuente.stop(fin); } catch (error) {
                if (error.name !== "InvalidStateError") throw error;
            }
        }
        setTimeout(() => {
            for (const fuente of pista.fuentes) fuente.disconnect();
            for (const nodo of pista.nodos) nodo.disconnect();
            pista.ganancia.disconnect();
            pista.canal.disconnect();
        }, 180);
    }

    _crearRuidoCarbonizacion(contexto) {
        const longitud = contexto.sampleRate;
        const buffer = contexto.createBuffer(1, longitud, contexto.sampleRate);
        const datos = buffer.getChannelData(0);
        for (let i = 0; i < longitud; i++) {
            datos[i] = Math.random() * 2 - 1;
        }
        return buffer;
    }
    alRayoMantener(activo) {
        if (activo) {
            if (this.rayoContinuo) return;
            const contexto = this.servicio.contexto;
            if (!contexto || contexto.state !== "running") return;
            const canal = this.servicio.crearCanalMaestro();
            if (!canal) return;

            const inicio = contexto.currentTime;
            const ganancia = contexto.createGain();
            ganancia.gain.setValueAtTime(0.0001, inicio);
            ganancia.gain.exponentialRampToValueAtTime(0.075, inicio + 0.045);
            canal.gain.value = 1;
            ganancia.connect(canal);

            const grave = contexto.createOscillator();
            grave.type = "sawtooth";
            grave.frequency.value = 48;
            const filtro = contexto.createBiquadFilter();
            filtro.type = "lowpass";
            filtro.frequency.value = 310;
            filtro.Q.value = 0.65;
            grave.connect(filtro);
            filtro.connect(ganancia);
            grave.start(inicio);

            const tono = contexto.createOscillator();
            tono.type = "triangle";
            tono.frequency.value = 72;
            const gananciaTono = contexto.createGain();
            gananciaTono.gain.value = 0.28;
            tono.connect(gananciaTono);
            gananciaTono.connect(ganancia);
            tono.start(inicio);

            const lfo = contexto.createOscillator();
            const gananciaLfo = contexto.createGain();
            lfo.frequency.value = 5.5;
            gananciaLfo.gain.value = 0.018;
            lfo.connect(gananciaLfo);
            gananciaLfo.connect(ganancia.gain);
            lfo.start(inicio);

            this.rayoContinuo = {
                canal,
                ganancia,
                fuentes: [grave, tono, lfo],
                nodos: [filtro, gananciaTono, gananciaLfo]
            };
            return;
        }

        const pista = this.rayoContinuo;
        if (!pista) return;
        this.rayoContinuo = null;
        const contexto = this.servicio.contexto;
        if (!contexto || contexto.state === "closed") return;
        const fin = contexto.currentTime + 0.08;
        pista.ganancia.gain.cancelScheduledValues(contexto.currentTime);
        pista.ganancia.gain.setTargetAtTime(0.0001, contexto.currentTime, 0.018);
        for (const fuente of pista.fuentes) {
            try { fuente.stop(fin); } catch (error) {
                if (error.name !== "InvalidStateError") throw error;
            }
        }
        setTimeout(() => {
            for (const fuente of pista.fuentes) fuente.disconnect();
            for (const nodo of pista.nodos) nodo.disconnect();
            pista.ganancia.disconnect();
            pista.canal.disconnect();
        }, 140);
    }
    alPisar(material) {
        const sonido = {
            [MATERIALES.ARENA]: "pasoArena",
            [MATERIALES.PIEDRA]: "pasoPiedra",
            [MATERIALES.TIERRA]: "pasoTierra"
        }[material];
        if (sonido) this.servicio.reproducir(sonido);
    }
    alCrearPunto() { this.servicio.reproducir("puntoCreado"); }
    alBorrarPunto() { this.servicio.reproducir("puntoBorrado"); }

    // --- Silencio ---

    establecerActivado(activado) {
        this.servicio.establecerSilenciado(!activado);
        this._sincronizarCasillas();
        if (activado) this.servicio.reproducir("boton");        // confirma que el sonido volvió
    }

    alternar() {
        this.establecerActivado(this.servicio.silenciado);
    }

    // --- Interno ---

    // Los navegadores sólo dejan iniciar el audio después de un gesto del usuario.
    _registrarDesbloqueo(documento) {
        const desbloquear = () => this.servicio.desbloquear();
        documento.addEventListener("pointerdown", desbloquear, true);
        documento.addEventListener("keydown", desbloquear, true);
    }

    _registrarSonidoDeBotones(documento) {
        documento.addEventListener("click", (evento) => {
            const boton = evento.target && evento.target.closest ? evento.target.closest("button") : null;
            if (!boton || boton.disabled) return;

            const elegido = boton.dataset.sonido;
            if (elegido === "ninguno") return;
            if (elegido === undefined && !this.sonidoEnBotones) return;

            this.servicio.reproducir(elegido === undefined ? "boton" : elegido);
        });
    }

    _registrarControlDeSilencio(documento, ventana) {
        this.casillas = Array.from(documento.querySelectorAll("[data-control-sonido]"));
        for (const casilla of this.casillas) {
            casilla.addEventListener("change", () => this.establecerActivado(casilla.checked));
        }
        this._sincronizarCasillas();

        ventana.addEventListener("keydown", (evento) => {
            if (evento.code !== "KeyM" || evento.repeat || evento.ctrlKey || evento.metaKey || evento.altKey) return;

            const destino = evento.target;
            if (destino && destino.closest && destino.closest('input[type="text"], textarea, select')) return;
            this.alternar();
        });
    }

    _sincronizarCasillas() {
        for (const casilla of this.casillas) casilla.checked = !this.servicio.silenciado;
    }
}
