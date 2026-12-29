class EquipoJugador {
    static OBJETOS = Object.freeze(["pico", "rayo"]);

    constructor() {
        this.indiceActivo = 0;
    }

    get objetoActivo() {
        return EquipoJugador.OBJETOS[this.indiceActivo];
    }

    cambiar(indiceONombre) {
        if (indiceONombre === "alternar") {
            this.indiceActivo = (this.indiceActivo + 1) % EquipoJugador.OBJETOS.length;
        } else if (typeof indiceONombre === "number") {
            this.indiceActivo = Math.max(0, Math.min(EquipoJugador.OBJETOS.length - 1, indiceONombre));
        } else {
            const indice = EquipoJugador.OBJETOS.indexOf(indiceONombre);
            if (indice >= 0) this.indiceActivo = indice;
        }
        return this.objetoActivo;
    }

    estaActivo(nombre) {
        return this.objetoActivo === nombre;
    }
}
