// Salud y oxígeno del jugador. Recibe las exposiciones detectadas por la física en cada paso fijo.
class SupervivenciaJugador {
    constructor(config, alMorir = null, alDano = null) {
        this.config = config;
        this.alMorir = alMorir;
        this.alDano = alDano;
        this.reiniciar();
    }

    reiniciar() {
        this.salud = this.config.saludMaxima;
        this.oxigeno = this.config.oxigenoMaximo;
        this.tiempoHastaDanoLava = this.config.intervaloDanoLavaSeg;
        this.tiempoHastaDanoAhogo = this.config.intervaloDanoAhogoSeg;
        this.causaMuerte = null;
        this.muerto = false;
    }

    actualizar(exposicion, dt) {
        if (this.muerto) return true;

        if (exposicion.tocaLava) {
            this.tiempoHastaDanoLava -= dt;
            if (this.tiempoHastaDanoLava <= 0) {
                this._danar("lava");
                this.tiempoHastaDanoLava = this.config.intervaloDanoLavaSeg;
            }
        } else {
            this.tiempoHastaDanoLava = this.config.intervaloDanoLavaSeg;
        }
        if (this.muerto) return true;

        if (exposicion.cabezaSumergida) {
            const oxigenoAntes = this.oxigeno;
            this.oxigeno = Math.max(
                0,
                this.oxigeno - this.config.consumoOxigenoPorSegundo * dt
            );

            if (oxigenoAntes > 0 && this.oxigeno === 0) {
                this.tiempoHastaDanoAhogo = this.config.intervaloDanoAhogoSeg;
            } else if (this.oxigeno === 0) {
                this.tiempoHastaDanoAhogo -= dt;
                if (this.tiempoHastaDanoAhogo <= 0) {
                    this._danar("ahogo");
                    this.tiempoHastaDanoAhogo = this.config.intervaloDanoAhogoSeg;
                }
            }
        } else {
            this.oxigeno = Math.min(
                this.config.oxigenoMaximo,
                this.oxigeno + this.config.recuperacionOxigenoPorSegundo * dt
            );
            this.tiempoHastaDanoAhogo = this.config.intervaloDanoAhogoSeg;
        }

        return this.muerto;
    }

    _danar(causa) {
        if (this.muerto) return;

        const dano = this.config.saludMaxima * this.config.fraccionDanoPorGolpe;
        this.salud = Math.max(0, this.salud - dano);
        if (this.alDano) this.alDano(causa);
        if (this.salud > 0) return;

        this.muerto = true;
        this.causaMuerte = causa;
        if (this.alMorir) this.alMorir(causa);
    }
}
