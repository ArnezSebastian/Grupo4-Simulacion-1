// Constantes globales del simulador. Todo número "mágico" vive acá y no repartido por las clases.

// Materiales: ids numéricos (es lo que se guarda en los Uint8Array). Los nombres sólo sirven para mostrar.
const MATERIALES = Object.freeze({
    NADA: 0, MURO: 1, ARENA: 2, PIEDRA: 3, AGUA: 4, TIERRA: 5, LAVA: 6,
    ROCA: 7, VAPOR: 8, CRISTAL: 9, BURBUJA_AGUA: 10, BURBUJA_LAVA: 11,
    MUSGO: 12, PASTO: 13
});
const NOMBRES_MATERIAL = Object.freeze({
    0: "nada", 1: "muro", 2: "arena", 3: "piedra", 4: "agua", 5: "tierra", 6: "lava",
    7: "roca", 8: "vapor", 9: "cristal", 10: "burbuja de agua", 11: "burbuja de lava",
    12: "musgo", 13: "pasto"
});
const COLORES_MATERIAL = Object.freeze({
    1: [107, 107, 107],
    2: [220, 190, 110],
    3: [90, 90, 98],
    4: [40, 110, 220],
    5: [139, 90, 43],
    6: [242, 83, 24],
    7: [42, 68, 88],
    8: [205, 215, 225],
    9: [130, 225, 235],
    10: [185, 235, 255],
    11: [255, 185, 60],
    12: [76, 124, 55],
    13: [92, 155, 55]
});

// Modos de la aplicación: el editor es el simulador original (puntos de Voronoi, borrador, pan de cámara);
// en el juego se controla un personaje.
const MODOS = Object.freeze({ EDITOR: "editor", JUEGO: "juego" });

const CONFIG = Object.freeze({
    // Tamaño del canvas en la pantalla de inicio. Al jugar o editar, el canvas toma el tamaño de la ventana
    // (o del recuadro del editor): con el mismo zoom se ve más o menos mundo, sin estirar nada.
    canvas: { ancho: 800, alto: 600, colorFondo: "#020202" },

    // Iluminación regional de bajo costo: oscurece cada píxel cuyo Voronoi no haya sido visitado.
    // Se aplica con una sola pasada sobre el buffer y no usa filtros ni geometría adicional.
    iluminacion: { activa: true, factorOscuridad: 0.38 },

    // Resolución INTERNA del canvas. El rasterizador pinta cada píxel del canvas en cada redibujado, así que su
    // costo sube con ancho × alto. En pantallas grandes se dibuja a 1/2, 1/3... del tamaño de la ventana y el
    // navegador estira la imagen (con image-rendering: pixelated, sin difuminar).
    //   escala: 0 = automática (el menor entero que entre en maxAncho × maxAlto); 1 = sin reducir; 2, 3... = fija.
    // compensarZoom: con escala > 1, el zoom del juego (zoomInicial, zoomMinJuego, zoomMaxJuego) se divide por la escala
    // (al nivel de zoom más cercano). Así cada celda mide lo mismo en pantalla que sin reducir y se ve el mismo trozo de
    // mundo; sólo cambia el detalle (los píxeles internos quedan "gruesos"). Con false, a igual zoom se ve menos mundo.
    resolucionInterna: { escala: 0, maxAncho: 1024, maxAlto: 640, compensarZoom: true },

    // Mundo lógico (en celdas). 2500x2500 = 6.25 M de celdas = 6.25 MB en un Uint8Array.
    mundo: { ancho: 2500, alto: 2500 },

    materiales: {
        porcentajeLlenadoMin: 0.25, // proporción vertical mínima de cada región ocupada por terreno
        porcentajeLlenadoMax: 0.5,  // proporción vertical máxima de cada región ocupada por terreno
        variacionSuperficie: 40,     // amplitud máxima de las ondulaciones en celdas
        // Relieve por región. Cada región cae en uno de estos tipos: [altura mín, altura máx, frecuencia mín, frecuencia máx].
        // La altura multiplica variacionSuperficie; la frecuencia es cuántas colinas caben (más alta = más angostas y seguidas).
        // Llano = pocas ondulaciones suaves, colinoso = muchas y altas. Ninguno es 0: ninguna región queda completamente plana.
        relieveTipos: [[0.35, 0.6, 0.6, 1], [0.8, 1.2, 1.2, 2], [1.4, 1.9, 2, 3]],
        probabilidadLava: 0.08,
        probabilidadLavaSubsuelo: 0.10,
        caidaMaximaCeldas: 3,
        probabilidadCaidaTierra: 1, // posibilidad por actualización; la tierra solo baja una celda
        probabilidadCaidaDiagonalTierra: 0.25,
        probabilidadFlujoHorizontalAgua: 1,
        alcanceFlujoHorizontalAgua: 6,
        probabilidadFlujoHorizontalLava: 0.55,
        alcanceFlujoHorizontalLava: 3,
        probabilidadMovimientoVapor: 0.5,
        probabilidadMovimientoBurbuja: 0.75,
        probabilidadMovimientoBurbujaLava: 0.65,
        probabilidadDisipacionVapor: 0.01,
        pixelesVaporPorPixelAgua: 20,
        probabilidadRodarPiedra: 0.01,
        recubrimientoSuperficial: { probabilidadMusgo: 0.38, probabilidadPasto: 0.48 },
        margenPrecargaPx: 500,
        margenSimulacionChunks: 1,
        celdasPorPaso: 1048576,
        // Sólo se humedece la celda sólida en contacto cardinal con agua; la roca volcánica exige estar fría.
        humedad: {
            saturacion: 255,
            secadoBase: 1,
            secadoPorGrado: 0.02,
            temperaturaMaxima: 100,
            temperaturaMaximaRoca: 80
        },
        // Tope de tiempo por frame para simular arena/agua. Si hay más bloques activos de los que entran, los que
        // quedan esperan en la cola y se simulan en los frames siguientes (la arena va más lenta, pero el juego no se traba).
        presupuestoMs: 10
    },
    // Termoconductividad (ver CampoTermico y SimuladorTermico). Cada celda guarda una temperatura en °C (Float32) y cada
    // paso la mezcla con sus 8 vecinos de la misma región, o a través de un pasaje abierto. Los cambios de estado de la materia
    // (agua que hierve, lava que se enfría, arena que se vitrifica...) salen de la temperatura, no del contacto directo.
    termico: {
        temperaturaAmbiente: 20,
        // Tope de tiempo por frame para difundir calor. Lo que no entra queda en la cola: el calor viaja más lento, no se traba el juego.
        presupuestoMs: 2.5,
        // Un bloque duerme cuando ninguna celda cambia más que esto (°C por paso). Más bajo = calor más lejos pero más bloques activos.
        umbralActividad: 0.2,
        // Cadencia: un bloque con calor en movimiento se recalcula cada `framesPorPaso` frames (30 veces por segundo a 60 fps) y su
        // conductividad se multiplica por lo mismo: el calor viaja a la misma velocidad con la mitad de trabajo.
        framesPorPaso: 2,
        // Peso de los vecinos en diagonal respecto de los de cruz (0.25 = difusión isótropa: el calor sale redondo, no cuadrado).
        factorDiagonal: 0.25,
        // 0..1: qué tan cerca del límite de estabilidad numérica se permite llegar. Cerca de 1 = difunde lo más rápido posible.
        margenEstabilidad: 0.9,
        // Mínimo entre redibujados provocados sólo por cambios de brillo/mapa de calor (los cambios de material redibujan al instante).
        intervaloRedibujadoMs: 150,
        // Las celdas sólidas empiezan a brillar al rojo desde esta temperatura y llegan al máximo en `brilloTope`.
        brilloDesde: 250,
        brilloTope: 650,        // = temperatura de fusión de la piedra: se pone al rojo vivo justo antes de derretirse
        // La lava se pinta más oscura cuanto más fría, pero ya con `lavaColorPleno` °C luce su color normal (a esa temperatura brilla igual).
        lavaColorPleno: 800,
        // 5 tonos de agua: índice 0 = más claro (superficie), índice 4 = más oscuro (profundidad).
        aguaColor: {
            profundidadMaxima: 48,      // celdas de agua hacia arriba hasta llegar al tono 4
            factorTemperatura: 0.008,   // cuánto empuja el exceso de temperatura (°C sobre ambiente) hacia tonos más claros/cálidos
            intervaloRedibujadoMs: 120, // cadencia para redibujar cuando cambia el tono térmico sin cambio de material
            tonos: [
                [115, 205, 255],        // 0: superficie (más claro)
                [78, 172, 240],         // 1
                [46, 134, 218],         // 2
                [24, 94, 178],          // 3
                [12, 56, 126]           // 4: mayor profundidad (más oscuro)
            ]
        },
        mapaCalorInicial: false,

        // Propiedades por material:
        //   conductividad: qué tan rápido pasa el calor por él (el par de materiales usa la media armónica: el eslabón lento manda).
        //   conductividadConsigo: (opcional) la que vale entre dos celdas de este MISMO material, si es distinta.
        //   capacidad:     cuánta energía hace falta para subirle 1 °C (agua y lava tardan en calentarse y en enfriarse; el aire casi nada).
        //   temperatura:   con la que nace la celda.
        //   recuperacion/objetivo: fuente térmica; cada paso la celda se acerca esa fracción a `objetivo`.
        materiales: {
            [MATERIALES.NADA]:         { conductividad: 0.012, capacidad: 0.35, temperatura: 20 },
            [MATERIALES.MURO]:         { conductividad: 0.06,  capacidad: 1, temperatura: 20 },
            [MATERIALES.ARENA]:        { conductividad: 0.07,  capacidad: 0.9, temperatura: 30 },
            [MATERIALES.PIEDRA]:       { conductividad: 0.09,  capacidad: 1, temperatura: 16 },
            [MATERIALES.AGUA]:         { conductividad: 0.10,  capacidad: 4, temperatura: 18 },
            [MATERIALES.TIERRA]:       { conductividad: 0.04,  capacidad: 1.1, temperatura: 23 },
            // La lava se mezcla (convección): reparte el calor ENTRE SUS CELDAS (`conductividadConsigo`) mucho mejor que la roca, así un
            // charco grande repone el borde que le enfría la piedra en vez de quemarse de golpe. Hacia otros materiales conduce como siempre
            // (`conductividad`). Su capacidad es algo mayor que la de la roca: guarda más calor que ella.
            [MATERIALES.LAVA]:         { conductividad: 0.10,  conductividadConsigo: 0.40, capacidad: 4, temperatura: 1250, recuperacion: 0.05, objetivo: 1250 },
            [MATERIALES.ROCA]:         { conductividad: 0.07,  capacidad: 1, temperatura: 18 },
            [MATERIALES.VAPOR]:        { conductividad: 0.015, capacidad: 0.8, temperatura: 100 },
            [MATERIALES.CRISTAL]:      { conductividad: 0.06,  capacidad: 1, temperatura: 20 },
            [MATERIALES.BURBUJA_AGUA]: { conductividad: 0.02,  capacidad: 0.8, temperatura: 100 },
            [MATERIALES.BURBUJA_LAVA]: { conductividad: 0.02,  capacidad: 0.8, temperatura: 1000 },
            [MATERIALES.MUSGO]:        { conductividad: 0.035, capacidad: 0.9, temperatura: 20 },
            [MATERIALES.PASTO]:        { conductividad: 0.035, capacidad: 0.9, temperatura: 23 }
        },

        // El aire de cada tipo de región tiende a su temperatura objetivo; los materiales sólo la toman al inicializarse.
        // Las temperaturas representan perfiles aproximados para los tipos actuales, no biomas explícitos.
        recuperacionAireRegion: 0.01,
        aireSegunRegion: {
            [MATERIALES.ARENA]: 30,
            [MATERIALES.PIEDRA]: 16,
            [MATERIALES.AGUA]: 18,
            [MATERIALES.TIERRA]: 23,
            [MATERIALES.LAVA]: 250,
            [MATERIALES.MUSGO]: 20,
            [MATERIALES.PASTO]: 23
        },

        // Cambios de estado. `tipo`: "sobre" (al llegar o pasar `umbral`) o "bajo" (al caer por debajo).
        //   contacto:          (opcional) la condición sólo vale si la celda toca ese material (de los 8 vecinos).
        //   probabilidad:      por paso, mientras se cumpla la condición (el cambio de fase no es instantáneo).
        //   calorLatente:      energía que el cambio le saca a los vecinos más calientes (evaporar y fundir ENFRÍAN lo de alrededor).
        //   temperaturaFinal:  temperatura de la celda ya transformada (omitido = la que tenía).
        //   destinoAlterno / probabilidadAlterno: a veces el producto es otro (el vapor que se enfría casi siempre
        //                      desaparece, y una de cada `pixelesVaporPorPixelAgua` veces vuelve a ser agua: llueve).
        fases: [
            { material: MATERIALES.AGUA,    tipo: "sobre", umbral: 100,  destino: MATERIALES.VAPOR,   probabilidad: 0.5,  calorLatente: 500, temperaturaFinal: 100 },
            { material: MATERIALES.LAVA,    tipo: "bajo",  umbral: 450,  destino: MATERIALES.ROCA,    probabilidad: 0.5 },
            // Lava que toca agua: se solidifica aunque todavía esté bastante caliente (costra de roca + vapor, el "lava + agua" de siempre).
            // Se templa a 450 °C para que la costra no se vuelva a fundir en el acto (la funde la lava de atrás, de a poco).
            { material: MATERIALES.LAVA,    tipo: "bajo",  umbral: 850,  contacto: MATERIALES.AGUA, destino: MATERIALES.ROCA, probabilidad: 0.5, temperaturaFinal: 450 },
            { material: MATERIALES.PIEDRA,  tipo: "sobre", umbral: 650,  destino: MATERIALES.LAVA,    probabilidad: 0.4,  calorLatente: 150 },
            { material: MATERIALES.ROCA,    tipo: "sobre", umbral: 650,  destino: MATERIALES.LAVA,    probabilidad: 0.4,  calorLatente: 150 },
            { material: MATERIALES.ARENA,   tipo: "sobre", umbral: 500,  destino: MATERIALES.CRISTAL, probabilidad: 0.6 },
            { material: MATERIALES.TIERRA,  tipo: "sobre", umbral: 350,  destino: MATERIALES.NADA,    probabilidad: 0.15 },
            { material: MATERIALES.VAPOR,   tipo: "bajo",  umbral: 60,   destino: MATERIALES.NADA,    probabilidad: 0.2,
              destinoAlterno: MATERIALES.AGUA, probabilidadAlterno: 0.05 }
        ]
    },
    optimizacion: {
        claveProcesamientoDirtyChunks: "voronoiland.optimizacion.dirtyChunks",
        procesamientoDirtyChunksInicial: false,
        // Zona de simulación en juego: materiales y temperatura sólo se actualizan hasta esta cantidad de cámaras de distancia del
        // jugador (en cada dirección ortogonal). Más lejos no se ve ni se va a ver pronto: los bloques se duermen con su trabajo
        // pendiente y se retoman solos al acercarse (o al entrar en la región / picar cerca).
        zonaActivaCamaras: 1
    },

    // velocidadTeclado: píxeles de pantalla por segundo al mover la cámara con WASD/flechas (modo editor).
    // zoomMinJuego / zoomMaxJuego: rango de zoom permitido mientras se juega (deben ser niveles de Camara.NIVELES_ZOOM).
    // suavizadoSeguimiento: qué tan rápido la cámara alcanza al jugador (más alto = más pegada).
    camara: {
        zoomInicial: 8,
        zoomMinJuego: 4,
        zoomMaxJuego: 8,
        velocidadTeclado: 700,
        suavizadoSeguimiento: 10,
        demoraMiradaMs: 450,
        desplazamientoMiradaCeldas: 28,
        suavizadoMiradaEntrada: 3,
        suavizadoMiradaSalida: 14
    },

    // Todo en CELDAS y SEGUNDOS (velocidad = celdas/s, gravedad = celdas/s²).
    // Con 1 píxel de sprite = 1 celda, el día que haya spritesheet el cuerpo debería medir ~8-12 x 14-20.
    jugador: {
        ancho: 7,
        alto: 12,
        pasoFisicaHz: 60,           // paso fijo de la física
        velocidad: 60,
        multiplicadorCorrer: 2,
        estamina: {
            maxima: 100,
            consumoSprintPorSegundo: 34,
            recuperacionEnReposoPorSegundo: 24,
            recuperacionEnMovimientoPorSegundo: 8,
            demoraTrasAgotarseSeg: 2,
            minimaParaReanudarSprint: 20
        },
        supervivencia: {
            saludMaxima: 100,
            fraccionDanoPorGolpe: 0.2,
            oxigenoMaximo: 100,
            consumoOxigenoPorSegundo: 10,
            recuperacionOxigenoPorSegundo: 25,
            intervaloDanoLavaSeg: 1,
            intervaloDanoAhogoSeg: 1
        },
        flashDano: {
            duracionMs: 140,
            intensidadMaxima: 0.85,
            color: [1, 1, 1]
        },
        distanciaPaso: 18,          // distancia horizontal recorrida entre pasos (en celdas)
        aceleracionSuelo: 600,
        aceleracionAire: 300,
        gravedad: 420,
        velocidadCaidaMax: 260,
        velocidadSalto: 140,        // altura del salto = v² / (2g) = unas 23 celdas
        velocidadCorteSalto: 55,    // soltar Espacio en el aire recorta el salto
        escalonMaximo: 2,           // desniveles que sube sin saltar (arena en pendiente)
        empujeMaximo: 10,           // distancia máxima para encontrar espacio libre si un material lo empotra
        histeresisCaidaMs: 500,     // tiempo sin apoyo para cambiar a la animación de caída
        histeresisAguaMs: 150,      // tiempo fuera del agua (en el aire) antes de dejar la animación de nado: evita el parpadeo en la superficie
        histeresisAguaCaminataMs: 300, // tiempo sin apoyo dentro del agua antes de pasar de caminar a nado en pendientes bajas
        liquido: { factorVelocidad: 0.55, factorGravedad: 0.3, velocidadCaidaMax: 50, velocidadNado: 70 },
        // zona: lado (en celdas) del cuadrado de la esquina que se inicializa y se barre buscando dónde aparecer.
        spawn: { zona: 96, margenLateral: 4, margenSuperior: 4 }
    },

    // Picar: radios del área circular según el material; se coloca junto al jugador hacia donde mira.
    // dureza = multiplicador del tiempo entre mordiscos (0 = no se puede picar).
    picar: {
        tasaHz: 20,
        // Forma ovalada del golpe. El radio longitudinal sigue la dirección del cursor y el transversal la atraviesa.
        factorRadioTransversal: 1.75, //se pone 1.75 para q tenga mayor altura q el PJ.
        radioPorMaterial: {
            [MATERIALES.ARENA]: 3.5,
            [MATERIALES.TIERRA]: 3.5,
            [MATERIALES.PIEDRA]: 1.5,
            [MATERIALES.ROCA]: 1.5,
            [MATERIALES.MUSGO]: 1.5,
            [MATERIALES.PASTO]: 1.5,
            [MATERIALES.CRISTAL]: 3.5,
            [MATERIALES.MURO]: 3.5
        },
        durezaBarrera: 4,
        grosorBaseBarreraPx: 5,
        dureza: {
            [MATERIALES.ARENA]: 1,
            [MATERIALES.TIERRA]: 1,
            [MATERIALES.PIEDRA]: 4,
            [MATERIALES.ROCA]: 4,
            [MATERIALES.MUSGO]: 2,
            [MATERIALES.PASTO]: 1,
            [MATERIALES.CRISTAL]: 0.5,
            [MATERIALES.AGUA]: 0,       // los líquidos y el vapor no se pican
            [MATERIALES.LAVA]: 0
        }
    },

    rayo: {
        alcanceCeldas: 160,
        eliminacionesPorSegundo: 60,
        celdasDetrasDelImpacto: 1,
        // Mantener el rayo sobre el límite entre dos regiones acumula calor hasta abrir el pasaje.
        // Soltar o dejar de apuntar al muro hace que esta carga decaiga lentamente.
        durezaRegionMs: 250,
        decaimientoRegionMultiplicador: 2,
        temperaturaQuemado: 650,
        radioQuemadoCeldas: 3,
        color: 0x74E8FF,
        colorImpacto: 0xDDFBFF,
        grosor: 10,
        resplandorAlfa: 0.42,
        resplandorExtraGrosor: 12,
        bloomFuerza: 7,
        bloomCalidad: 3
    },

    puntos: {
        max: 300,               // los ids de región van en un Uint16Array: no hay tope de 255 como antes.
        distMinima: 35,         // distancia mínima entre puntos (en celdas).
        aleatorios: 120,        // cantidad que genera el botón "Generar puntos random".
        intervaloCreacionMs: 1000, // espera mínima entre puntos colocados manualmente.
        radioSemilla: 3         // radio del cuadradito blanco de cada semilla (en píxeles de pantalla).
    },

    muro: { grosorInicial: 5, color: [107, 107, 107] },

    // Destellos del agua (ver ParticulasAgua): píxeles claros que aparecen y se desvanecen sobre el agua (sin moverse). Aparecen en
    // las regiones de agua que el jugador despertó (entró o les abrió un pasaje). Unidades: celdas y segundos.
    agua: {
        activado: true,
        maximo: 240,                    // destellos a la vez
        porSegundo: 150,                // cuántos nacen por segundo (hasta llegar al máximo)
        intentosPorDestello: 8,         // celdas al azar que se prueban para encontrar agua visible de una región activa
        fraccionSuperficie: 0.6,        // proporción de destellos que van en la superficie del agua (el resto, más adentro)
        vidaMin: 1.5, vidaMax: 3.5,
        largoMin: 2, largoMax: 5,       // ancho del destello en celdas (se recorta si el agua de la región termina antes); el alto es `alto`
        alto: 1,
        alfaSuperficie: 1, alfaInterior: 0.65,
        colorSuperficie: 0xEAFBFF, colorInterior: 0xA8E4FF
    },

    // Partículas del jugador (unidades: celdas, celdas/s, segundos). Ver ParticulasJugador.
    // `maximo` es el tamaño del pool: si se agota, se reutilizan las más viejas.
    particulas: {
        activadas: true,
        maximo: 300,
        // Caminar y aterrizar: mismo efecto. La cantidad va de cantidadMin (intensidad 0) a cantidadMax (caída a velocidad máxima).
        polvo: {
            cantidadMin: 4, cantidadMax: 12,
            velocidadHorizontal: 20, velocidadVertical: 22, gravedad: 25, arrastre: 2.5,
            vidaMin: 0.35, vidaMax: 0.65, tamanioMin: 1, tamanioMax: 2.2,
            intensidadPaso: 0.15   // un paso equivale a un aterrizaje muy suave
        },
        // Picar: trocitos del material que saltan hacia el jugador y caen.
        esquirlas: {
            cantidad: 8, abanico: 1.1,
            velocidadMin: 35, velocidadMax: 95, impulsoArriba: 25, gravedad: 340,
            vidaMin: 0.45, vidaMax: 0.85, tamanioMin: 0.6, tamanioMax: 1.4
        },
        // Sólo en materiales duros (piedra, roca, muro).
        chispas: {
            cantidad: 3, abanico: 1.3, color: [255, 235, 150],
            velocidadMin: 70, velocidadMax: 140, gravedad: 180,
            vidaMin: 0.12, vidaMax: 0.26, tamanioMin: 0.5, tamanioMax: 0.9
        },
        burbujas: {
            intervaloMinMs: 1800,
            intervaloMaxMs: 3200,
            intervaloOxigenoBajoMs: 700,
            oxigenoBajoPorcentaje: 35,
            velocidadHorizontal: 3,
            velocidadAscensoMin: 8,
            velocidadAscensoMax: 13,
            gravedad: 1.5,
            arrastre: 0.15,
            vidaMin: 1.2,
            vidaMax: 2.2,
            tamanioMin: 0.85,
            tamanioMax: 1.35
        },
        gotasAgua: {
            adheridaTamanioMin: 1.2,
            adheridaTamanioMax: 1.5,
            salpicaduraTamanioMin: 1.7,
            salpicaduraTamanioMax: 1.90,
            rippleTamanioBase: 1.2
        }
    },

    colores: {
        semilla: [255, 255, 255],
        vacio: [2, 2, 2],               // dentro del mundo, sin puntos.
        fueraDelMundo: [30, 30, 38]     // fuera de los límites del mundo (cámara alejada).
    },

    hud: { intervaloMs: 100 },          // cada cuánto se refresca el texto del HUD.

    // Sonido (Web Audio API). Los efectos se sintetizan al momento (ver definicionesSonido.js): no hay archivos de audio.
    audio: {
        volumenMaestro: 0.5,            // 0..1
        maxVoces: 12,                   // efectos simultáneos como máximo
        sonidoEnBotones: true,          // click suave al presionar cualquier botón de la interfaz
        claveSilencio: "voronoiland.audio.silenciado",  // dónde se recuerda si el usuario silenció el sonido
        musica: 28,                     // volumen inicial de la música de inicio y del editor (0..100)
        ambiente: 28,                   // volumen inicial del ambiente del juego (0..100)
        intervaloAmbienteMs: 250        // frecuencia máxima de actualización de región para el ambiente
    }
});
