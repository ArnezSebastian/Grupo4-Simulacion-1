// Zona del mundo (en bloques de 32x32) donde vale la pena simular materiales y temperatura.
//
// En juego se centra en el jugador y llega hasta `zonaActivaCamaras` cámaras de distancia en cada dirección ortogonal:
// lo que queda más lejos ni se ve ni se va a ver pronto, así que no se gasta CPU en moverlo ni en calentarlo.
// Los bloques que quedan afuera NO se pierden: se "duermen" con su trabajo pendiente (ver MundoCeldas.flagsBloqueActivo
// y CampoTermico.flagsBloque) y se retoman solos cuando el jugador vuelve a acercarse.
//
// La máscara tiene un byte por bloque (1 = dentro). Cuando no hay zona limitada (editor) vale 1 en todos los bloques,
// así quien la consulta no necesita tratar ese caso aparte: `if (mascara[bloqueId] === 0) dormir(...)`.
class ZonaActiva {
    constructor(bloquesAncho, bloquesAlto) {
        this.bloquesAncho = bloquesAncho;
        this.bloquesAlto = bloquesAlto;
        this.mascara = new Uint8Array(bloquesAncho * bloquesAlto).fill(1);
        this.limitada = false;
        // Rectángulo de bloques (inclusive). Sin limitar abarca todo el mundo.
        this.bx0 = 0;
        this.by0 = 0;
        this.bx1 = bloquesAncho - 1;
        this.by1 = bloquesAlto - 1;
        // Sube cada vez que cambia el conjunto de bloques de la zona: quien tenga bloques dormidos lo usa para despertarlos.
        this.version = 0;
    }

    // Limita la zona al rectángulo [x0, x1] x [y0, y1] (en celdas). Devuelve true si el conjunto de bloques cambió.
    definir(x0, y0, x1, y1) {
        const bx0 = Math.max(0, Math.floor(x0 / 32));
        const by0 = Math.max(0, Math.floor(y0 / 32));
        const bx1 = Math.min(this.bloquesAncho - 1, Math.floor(x1 / 32));
        const by1 = Math.min(this.bloquesAlto - 1, Math.floor(y1 / 32));
        if (this.limitada && bx0 === this.bx0 && by0 === this.by0 && bx1 === this.bx1 && by1 === this.by1) return false;

        if (this.limitada) this._pintar(this.bx0, this.by0, this.bx1, this.by1, 0);
        else this.mascara.fill(0);
        this._pintar(bx0, by0, bx1, by1, 1);

        this.limitada = true;
        this.bx0 = bx0;
        this.by0 = by0;
        this.bx1 = bx1;
        this.by1 = by1;
        this.version++;
        return true;
    }

    // Sin límite: todo el mundo vuelve a contar como activo (por ejemplo, en el editor).
    liberar() {
        if (!this.limitada) return false;
        this.mascara.fill(1);
        this.limitada = false;
        this.bx0 = 0;
        this.by0 = 0;
        this.bx1 = this.bloquesAncho - 1;
        this.by1 = this.bloquesAlto - 1;
        this.version++;
        return true;
    }

    contiene(bloqueId) {
        return this.mascara[bloqueId] !== 0;
    }

    _pintar(bx0, by0, bx1, by1, valor) {
        for (let by = by0; by <= by1; by++) {
            const base = by * this.bloquesAncho;
            for (let bx = bx0; bx <= bx1; bx++) this.mascara[base + bx] = valor;
        }
    }
}
