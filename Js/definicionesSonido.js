// Catálogo de efectos de sonido. Cada efecto es DATOS (qué voces suenan y cómo evolucionan), no código:
// SintetizadorSonidos los convierte en nodos de Web Audio en el momento de reproducirlos, así que no hay archivos
// de audio. Para cambiar cómo suena algo, o agregar un efecto nuevo (por ejemplo un picado distinto según el
// material), sólo hay que tocar este archivo.
//
// Un efecto:
//   minIntervaloMs: tiempo mínimo entre dos reproducciones del mismo efecto (evita que se apilen)
//   variacionTono:  0..1, cuánto varía el tono al azar en cada reproducción (0.05 = ±5%): suena menos repetitivo
//   voces:          lista de voces que suenan a la vez (ver abajo)
//
// Una voz:
//   tipo:       "oscilador" (un tono) | "ruido" (ruido blanco: golpes, roces)
//   onda:       "sine" | "triangle" | "square" | "sawtooth"            (sólo osciladores)
//   frecuencia: Hz fijos, o una curva [[segundos, Hz], ...] que se recorre de forma exponencial
//               (sólo osciladores: es el tono)
//   filtro:     { tipo: "bandpass" | "lowpass" | "highpass", frecuencia: Hz o curva, q }   (obligatorio en el ruido)
//   inicio:     segundos de retraso respecto del comienzo del efecto (por defecto 0)
//   duracion:   segundos que dura la voz
//   ataque:     segundos que tarda en llegar al volumen máximo (por defecto 0.003)
//   volumen:    0..1 (el volumen general se regula aparte, en CONFIG.audio.volumenMaestro)
const DEFINICIONES_SONIDO = Object.freeze({

    // Click suave de interfaz.
    boton: {
        minIntervaloMs: 40,
        variacionTono: 0.02,
        voces: [
            { tipo: "oscilador", onda: "triangle", frecuencia: [[0, 1100], [0.05, 820]], duracion: 0.07, ataque: 0.003, volumen: 0.35 }
        ]
    },

    // Salto: un "boing" corto que sube de tono.
    salto: {
        minIntervaloMs: 80,
        variacionTono: 0.05,
        voces: [
            {
                tipo: "oscilador", onda: "square", frecuencia: [[0, 230], [0.14, 560]],
                filtro: { tipo: "lowpass", frecuencia: 1400, q: 0.7 },
                duracion: 0.17, ataque: 0.006, volumen: 0.22
            },
            { tipo: "oscilador", onda: "sine", frecuencia: [[0, 460], [0.14, 1120]], duracion: 0.14, ataque: 0.006, volumen: 0.12 }
        ]
    },

    // Brazada clásica: barrido breve parecido al salto, pero más grave y apagado.
    braceo: {
        minIntervaloMs: 80,
        variacionTono: 0.05,
        voces: [
            {
                tipo: "oscilador",
                onda: "square",
                frecuencia: [[0, 135], [0.14, 390]],
                filtro: { tipo: "lowpass", frecuencia: 950, q: 0.65 },
                duracion: 0.17,
                ataque: 0.006,
                volumen: 0.18
            },
            {
                tipo: "oscilador",
                onda: "triangle",
                frecuencia: [[0, 270], [0.14, 780]],
                filtro: { tipo: "lowpass", frecuencia: 1050, q: 0.55 },
                duracion: 0.14,
                ataque: 0.006,
                volumen: 0.09
            }
        ]
    },

    // Impacto del rayo: descarga corta, grave y seca contra el material.
    rayoImpacto: {
        minIntervaloMs: 70,
        variacionTono: 0.05,
        voces: [
            {
                tipo: "ruido",
                filtro: { tipo: "bandpass", frecuencia: [[0, 1450], [0.08, 380]], q: 1.1 },
                duracion: 0.09,
                ataque: 0.001,
                volumen: 0.24
            },
            {
                tipo: "oscilador",
                onda: "square",
                frecuencia: [[0, 125], [0.11, 42]],
                filtro: { tipo: "lowpass", frecuencia: 720, q: 0.65 },
                duracion: 0.12,
                ataque: 0.001,
                volumen: 0.19
            },
            {
                tipo: "oscilador",
                onda: "triangle",
                frecuencia: [[0, 280], [0.09, 75]],
                filtro: { tipo: "lowpass", frecuencia: 820, q: 0.55 },
                duracion: 0.1,
                ataque: 0.002,
                volumen: 0.08
            }
        ]
    },

    // Golpe de pico: un "tac" (ruido filtrado) con un golpe grave abajo. Igual para todos los materiales.
    picar: {
        minIntervaloMs: 120,
        conEco: true,       // único efecto que lleva el eco de la cueva (bioma de piedra)
        variacionTono: 0.06,
        voces: [
            {
                tipo: "ruido", filtro: { tipo: "bandpass", frecuencia: [[0, 2200], [0.09, 700]], q: 1.4 },
                duracion: 0.1, ataque: 0.002, volumen: 0.5
            },
            { tipo: "oscilador", onda: "sine", frecuencia: [[0, 190], [0.09, 70]], duracion: 0.11, ataque: 0.002, volumen: 0.5 },
            { tipo: "oscilador", onda: "square", frecuencia: [[0, 950], [0.02, 600]], duracion: 0.03, ataque: 0.001, volumen: 0.1 }
        ]
    },

    //Daño del jugador:
    // Golpe de daño al jugador: transitorio seco de ruido filtrado + caída grave amortiguada.
    dano: {
        minIntervaloMs: 90,
        variacionTono: 0.05,
        voces: [
            {
                tipo: "ruido",
                filtro: { tipo: "bandpass", frecuencia: [[0, 1450], [0.09, 360]], q: 1.1 },
                duracion: 0.1,
                ataque: 0.001,
                volumen: 0.42
            },
            {
                tipo: "oscilador",
                onda: "triangle",
                frecuencia: [[0, 175], [0.13, 52]],
                duracion: 0.14,
                ataque: 0.001,
                volumen: 0.48
            },
            {
                tipo: "oscilador",
                onda: "sine",
                frecuencia: [[0, 95], [0.14, 42]],
                duracion: 0.15,
                ataque: 0.002,
                volumen: 0.32
            }
        ]
    },

    // Pasos con timbres distintos para arena, piedra y tierra.
    pasoArena: {
        minIntervaloMs: 80,
        variacionTono: 0.08,
        voces: [
            { tipo: "ruido", filtro: { tipo: "bandpass", frecuencia: [[0, 900], [0.12, 420]], q: 0.7 }, duracion: 0.13, ataque: 0.004, volumen: 0.28 },
            { tipo: "oscilador", onda: "sine", frecuencia: [[0, 125], [0.11, 72]], duracion: 0.13, ataque: 0.004, volumen: 0.2 }
        ]
    },
    pasoPiedra: {
        minIntervaloMs: 80,
        variacionTono: 0.04,
        voces: [
            { tipo: "ruido", filtro: { tipo: "lowpass", frecuencia: [[0, 520], [0.07, 180]], q: 0.8 }, duracion: 0.08, ataque: 0.001, volumen: 0.16 },
            { tipo: "oscilador", onda: "triangle", frecuencia: [[0, 145], [0.07, 62]], duracion: 0.09, ataque: 0.001, volumen: 0.38 },
            { tipo: "oscilador", onda: "sine", frecuencia: [[0, 82], [0.08, 48]], duracion: 0.1, ataque: 0.002, volumen: 0.18 }
        ]
    },
    pasoTierra: {
        minIntervaloMs: 80,
        variacionTono: 0.08,
        voces: [
            { tipo: "ruido", filtro: { tipo: "bandpass", frecuencia: [[0, 680], [0.09, 300]], q: 0.9 }, duracion: 0.1, ataque: 0.003, volumen: 0.24 },
            { tipo: "oscilador", onda: "sine", frecuencia: [[0, 105], [0.09, 58]], duracion: 0.1, ataque: 0.003, volumen: 0.26 }
        ]
    },

    // Se crea un punto (o varios): dos notas rápidas que suben.
    puntoCreado: {
        minIntervaloMs: 60,
        variacionTono: 0,
        voces: [
            { tipo: "oscilador", onda: "sine", frecuencia: 660, duracion: 0.09, ataque: 0.004, volumen: 0.3 },
            { tipo: "oscilador", onda: "sine", frecuencia: 990, inicio: 0.07, duracion: 0.14, ataque: 0.004, volumen: 0.3 }
        ]
    },

    // Se borra un punto (o todos): un tono que cae, con un soplido corto.
    puntoBorrado: {
        minIntervaloMs: 60,
        variacionTono: 0,
        voces: [
            { tipo: "oscilador", onda: "triangle", frecuencia: [[0, 520], [0.16, 170]], duracion: 0.18, ataque: 0.004, volumen: 0.33 },
            {
                tipo: "ruido", filtro: { tipo: "bandpass", frecuencia: [[0, 900], [0.08, 300]], q: 0.9 },
                duracion: 0.08, ataque: 0.002, volumen: 0.12
            }
        ]
    }
});
