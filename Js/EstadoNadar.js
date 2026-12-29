// Nado: sólo en agua y sin apoyo. Mantener Espacio repite la brazada; soltarlo deja el sprite quieto en el primer cuadro.
// La física no cambia: esta clase sólo decide qué se ve.
class EstadoNadar extends Estado {
    constructor(vista, alBracear = null) {
        super(vista, "nadar", "nadar");
        this.espacioPrevio = false;
        this.braceando = false;
        this.alBracear = alBracear;
    }

    enter(contexto) {
        // Si ya se llega con Espacio apretado (p. ej. cayendo al agua), cuenta como una presión nueva: la física ya lo está subiendo.
        this.espacioPrevio = false;
        if (contexto.jugador.vy > 0 && contexto.jugador.enAgua && !contexto.intencion.saltar) {
            this._empezarBrazada(true);
        } else {
            this._reposar();
        }
    }

    update(contexto, deltaMs) {
        const espacio = contexto.intencion.saltar === true;
        if (espacio && !this.espacioPrevio) this._empezarBrazada(false);
        this.espacioPrevio = espacio;

        if (!this.braceando) return;
        this.vista.actualizarAnimacion(deltaMs);
        if (this.vista.animacionTerminada) {
            if (espacio) this._empezarBrazada(false);
            else if (contexto.jugador.vy > 0 && contexto.jugador.enAgua) this._empezarBrazada(true);
            else this._reposar();
        }
    }

    _empezarBrazada(silenciosa = false) {
        this.braceando = true;
        this.vista.reproducirAnimacion(this.animacion, true);
        if (!silenciosa && this.alBracear) this.alBracear();
    }

    _reposar() {
        this.braceando = false;
        this.vista.fijarCuadro(this.animacion, 0);
    }
}
