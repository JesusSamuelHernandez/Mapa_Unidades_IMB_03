// CONFIGURACIÓN INICIAL
mapboxgl.accessToken = CONFIG.MAPBOX_TOKEN;

const TEMAS = [
    { style: 'mapbox://styles/mapbox/light-v11',   oscuro: false, icono: 'moon'  },
    { style: 'mapbox://styles/mapbox/dark-v11',    oscuro: true,  icono: 'map'   },
    { style: 'mapbox://styles/mapbox/streets-v12', oscuro: false, icono: 'sun'   },
];
let temaIdx   = parseInt(localStorage.getItem('temaIdx'), 10);
if (![0, 1, 2].includes(temaIdx)) temaIdx = 0;
let modoOscuro = TEMAS[temaIdx].oscuro;

const map = new mapboxgl.Map({
    container: 'map',
    style: TEMAS[temaIdx].style,
    center: [-99.1332, 19.4326],
    zoom: 4.5,
    pitch: 45,
    bearing: -10
});

// NavigationControl removido — controles centralizados en menú derecho

// VARIABLES GLOBALES
let datosHospitales = {};
let datosMedicamentos = {};
let datosExistencias = [];
let datosEstadosGeo = null;
let datosAGEB = null;
const cacheAGEB = new Map(); // CVE_ENT → features[] ya transformados a WGS84
let capaAGEBActiva = false;

// Primer nivel
const cachePrimerNivel = new Map(); // CVE_ENT → features[]
let capaPrimerNivelActiva = false;
let marcadoresPrimerNivel = [];
let popupPrimerNivel = null;
let hoveredEstadoId      = null;
let selectedEstadoIds    = new Set();
let estadosSeleccionados = [];
let lineaSeleccionadaId  = null;
let lineaPopup           = null;
let redCercanaActiva     = false;
let datosPinesRed        = [];
let datosListos = false;
let listenersCapasConfigurados = false;

// Pins DOM
let marcadoresPines = [];
let pinPopup = null;

// Routing
let modoRuta = false;
let origenRuta = null;    // { clues, nombre, coords: [lon, lat] }
let destinoRuta = null;
let marcadorOrigen = null;
let marcadorDestino = null;
let rutaDebounceTimer = null;
let contadorPeticionesRuta = 0;
const MAX_PETICIONES_RUTA = 50;

// Isócronas
let modoIsocronas = false;

// Unidades visibles (filtradas por estado actual) — usadas por herramienta de cercanía
let unidadesVisibles = [];
let pinOrigenCercanas = null;       // elemento DOM del pin resaltado como origen (legado)
let marcadorOrigenCercanas = null;  // marcador Mapbox colocado en el punto libre de clic
let marcadorOrigenIsocrona = null;  // marcador Mapbox del punto X en isócronas
let popupOrigenIsocrona    = null;  // popup con coordenadas del punto X
let tipoIsocronaEstandar = true;  // true = desde unidad, false = desde punto X
let isocrona_debounceTimer = null;

// ─── CARGA INICIAL DE DATOS ───────────────────────────────────────────────────

map.on('load', async () => {
    try {
        console.log("Iniciando carga de datos...");

        const [resHosp, resMed, resEdo, resIndice] = await Promise.all([
            fetch('./data/hospitales.json'),
            fetch('./data/medicamentos.json'),
            // fetch('./data/existencias.json'),  // DESHABILITADO — herramienta buscador por clave inactiva
            fetch('./data/ESTADOS_IMSB.json'),
            fetch('./data/indice_busqueda.json')
        ]);

        datosHospitales = await resHosp.json();
        datosMedicamentos = await resMed.json();
        // datosExistencias = await resExis.json();  // DESHABILITADO — descomentar junto con el fetch de arriba
        datosEstadosGeo = await resEdo.json();
        prepararIndiceBusqueda(await resIndice.json());

        // 1. Llenar el selector de medicamentos
        const selectorMed = document.getElementById('selector-medicamento');
        const clavesOrdenadas = Object.keys(datosMedicamentos).sort((a, b) =>
            datosMedicamentos[a].localeCompare(datosMedicamentos[b])
        );

        const todasLasOpciones = clavesOrdenadas.map(clave => ({
            value: clave,
            desc: datosMedicamentos[clave],
            searchStr: `${datosMedicamentos[clave]} ${clave}`.toLowerCase()
        }));

        clavesOrdenadas.forEach(clave => {
            const opt = document.createElement('option');
            opt.value = clave;
            selectorMed.appendChild(opt);
        });

        const inputBusqueda   = document.getElementById('busqueda-med');
        const listaMed        = document.getElementById('lista-med');
        const medSeleccionado = document.getElementById('med-seleccionado');
        const medTexto        = document.getElementById('med-seleccionado-texto');
        const btnLimpiar      = document.getElementById('btn-limpiar-med');

        function mostrarSugerencias(termino) {
            const t = termino.toLowerCase().trim();
            if (!t) { listaMed.style.display = 'none'; return; }
            const coincidencias = todasLasOpciones.filter(op => op.searchStr.includes(t)).slice(0, 10);
            if (!coincidencias.length) { listaMed.style.display = 'none'; return; }
            listaMed.innerHTML = '';
            coincidencias.forEach(op => {
                const item = document.createElement('div');
                item.className = 'sugerencia-item';
                item.innerHTML = `<span class="clave-tag">${op.value}</span>${op.desc}`;
                item.addEventListener('mousedown', () => seleccionarMed(op));
                item.addEventListener('touchend', (e) => { e.preventDefault(); e.stopPropagation(); seleccionarMed(op); });
                listaMed.appendChild(item);
            });
            listaMed.style.display = 'block';
        }

        function seleccionarMed(op) {
            selectorMed.value = op.value;
            inputBusqueda.value = '';
            listaMed.style.display = 'none';
            medTexto.textContent = `${op.value} — ${op.desc}`;
            medSeleccionado.style.display = 'flex';
            actualizarSelectorEstados(op.value);
            aplicarFiltros();
        }

        function limpiarMed() {
            if (redCercanaActiva) desactivarModoCercanas();
            selectorMed.value = '';
            inputBusqueda.value = '';
            listaMed.style.display = 'none';
            medSeleccionado.style.display = 'none';
            actualizarSelectorEstados('');
            aplicarFiltros();
        }

        inputBusqueda.addEventListener('input', (e) => mostrarSugerencias(e.target.value));
        inputBusqueda.addEventListener('blur', () => setTimeout(() => { listaMed.style.display = 'none'; }, 150));
        inputBusqueda.addEventListener('focus', (e) => { if (e.target.value) mostrarSugerencias(e.target.value); });
        // Evita que Mapbox capture los eventos táctiles del input en móvil
        inputBusqueda.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
        inputBusqueda.addEventListener('click',      (e) => e.stopPropagation());
        btnLimpiar.addEventListener('click', limpiarMed);

        document.getElementById('btn-restablecer').addEventListener('click', () => {
            if (redCercanaActiva) desactivarModoCercanas();
            if (modoRuta || origenRuta || destinoRuta) limpiarRuta(true);
            selectorMed.value = '';
            inputBusqueda.value = '';
            listaMed.style.display = 'none';
            medSeleccionado.style.display = 'none';
            actualizarSelectorEstados('');
            estadosSeleccionados = [];
            document.getElementById('selector-estado').value = '';
            aplicarFiltros();
            actualizarUIEstados();
            map.flyTo({ center: [-99.1332, 19.4326], zoom: 4.5, pitch: 0, bearing: 0, duration: 1000 });
        });

        // Toggle panel izquierdo
        document.getElementById('btn-toggle-panel').addEventListener('click', () => {
            const oculto = document.getElementById('console').classList.toggle('oculto');
            document.getElementById('btn-toggle-panel').textContent = oculto ? '▶' : '◀';
        });

        // Botón Home: deseleccionar estados y volver a vista nacional
        document.getElementById('btn-home').addEventListener('click', () => {
            estadosSeleccionados = [];
            sincronizarResaltadosEstados([]);
            actualizarUIEstados();
            aplicarFiltros();
            map.flyTo({ center: [-102, 23.5], zoom: 4.8, pitch: 45, bearing: -10, duration: 1200 });
        });

        // Menú derecho: abrir/cerrar
        document.getElementById('btn-menu-derecho').addEventListener('click', (e) => {
            e.stopPropagation();
            document.getElementById('panel-menu-derecho').classList.toggle('visible');
        });
        // Cerrar menú al hacer clic fuera
        document.addEventListener('click', () => {
            document.getElementById('panel-menu-derecho').classList.remove('visible');
        });

        // Panel de resultados: colapsar
        document.getElementById('btn-toggle-resultados').addEventListener('click', () => {
            const colapsado = document.getElementById('panel-resultados').classList.toggle('colapsado');
            document.getElementById('btn-toggle-resultados').textContent = colapsado ? '▼' : '▲';
        });

        // Botón de capas
        document.getElementById('btn-capas').addEventListener('click', (e) => {
            e.stopPropagation();
            document.getElementById('panel-menu-derecho').classList.remove('visible');
            document.getElementById('panel-capas').classList.toggle('visible');
            document.getElementById('btn-capas').classList.toggle('activo',
                document.getElementById('panel-capas').classList.contains('visible'));
        });
        document.getElementById('toggle-ageb').addEventListener('click', toggleCapaAGEB);
        document.getElementById('toggle-primer-nivel').addEventListener('click', toggleCapaPrimerNivel);
        // Cerrar panel-capas al hacer clic fuera
        document.addEventListener('click', () => {
            const panel = document.getElementById('panel-capas');
            if (panel.classList.contains('visible')) {
                panel.classList.remove('visible');
                document.getElementById('btn-capas').classList.remove('activo');
            }
        });
        document.getElementById('panel-capas').addEventListener('click', (e) => e.stopPropagation());

        document.getElementById('btn-modo').addEventListener('click', toggleModo);
        document.getElementById('btn-ruta').addEventListener('click', toggleModoRuta);
        document.getElementById('btn-limpiar-ruta').addEventListener('click', () => limpiarRuta(true));
        document.getElementById('btn-isocronas').addEventListener('click', toggleModoIsocronas);
        document.getElementById('btn-limpiar-isocrona').addEventListener('click', desactivarModoIsocronas);
        document.getElementById('btn-cercanas').addEventListener('click', toggleModoCercanas);
        document.getElementById('btn-limpiar-cercanas').addEventListener('click', desactivarModoCercanas);
        document.getElementById('btn-tipo-estandar').addEventListener('click', () => setTipoIsocrona(true));
        document.getElementById('btn-tipo-manual').addEventListener('click', () => setTipoIsocrona(false));
        document.getElementById('selector-estado').addEventListener('change', (e) => {
            const val = e.target.value;
            estadosSeleccionados = val ? [val] : [];
            aplicarFiltros();
            actualizarUIEstados();
        });
        document.getElementById('selector-medicamento').addEventListener('change', aplicarFiltros);

        document.getElementById('btn-todos-estados').addEventListener('click', () => {
            estadosSeleccionados = [];
            document.getElementById('selector-estado').value = '';
            aplicarFiltros();
            actualizarUIEstados();
            map.flyTo({ center: [-99.1332, 19.4326], zoom: 4.5, pitch: 0, bearing: 0, duration: 1000 });
        });

        // 2. Llenar el selector de estados
        actualizarSelectorEstados('');

        // 3. Marcar datos listos e inicializar capas
        datosListos = true;
        inicializarCapas();
        actualizarContador(null);
        actualizarBtnModo();

        // Tour de bienvenida (desactivado temporalmente)
        // setTimeout(iniciarTour, 800);

        console.log("Sistema listo.");

    } catch (error) {
        console.error("Error cargando los archivos JSON. Revisa la carpeta /data", error);
    }
});

// Re-inicializar capas cada vez que cambia el estilo (incluyendo toggle modo)
map.on('style.load', () => {
    if (datosListos) {
        hoveredEstadoId = null;
        // Limpiar marcadores DOM (pines y ruta) — el style.load destruye los sources WebGL
        limpiarPines();
        origenRuta = null;
        destinoRuta = null;
        if (marcadorOrigen) { marcadorOrigen.remove(); marcadorOrigen = null; }
        if (marcadorDestino) { marcadorDestino.remove(); marcadorDestino = null; }
        const infoEl = document.getElementById('ruta-info');
        if (infoEl) infoEl.style.display = 'none';
        if (modoRuta) actualizarPanelRuta();
        clearTimeout(isocrona_debounceTimer);
        if (modoIsocronas) {
            const isoStyleEl = document.getElementById('isocrona-estado');
            isoStyleEl.textContent = 'Haz clic en una unidad médica.';
            isoStyleEl.classList.add('waiting-click');
        }
        inicializarCapas();
    }
});

// ─── INICIALIZACIÓN DE CAPAS (se ejecuta en cada cambio de estilo) ────────────

function inicializarCapas() {
    // --- TERRENO 3D ---
    map.addSource('mapbox-dem', {
        'type': 'raster-dem',
        'url': 'mapbox://mapbox.mapbox-terrain-dem-v1',
        'tileSize': 512,
        'maxzoom': 14
    });
    map.setTerrain({ 'source': 'mapbox-dem', 'exaggeration': 3 });

    map.addLayer({
        'id': 'hillshade',
        'type': 'hillshade',
        'source': 'mapbox-dem',
        'paint': {
            'hillshade-exaggeration': 0.5,
            'hillshade-shadow-color': modoOscuro ? '#000000' : '#473B24',
            'hillshade-highlight-color': modoOscuro ? '#555555' : '#ffffff',
            'hillshade-illumination-direction': 335
        }
    });

    map.addLayer({
        'id': 'sky',
        'type': 'sky',
        'paint': {
            'sky-type': 'atmosphere',
            'sky-atmosphere-sun': [0.0, 0.0],
            'sky-atmosphere-sun-intensity': 15
        }
    });

    // --- CAPA DE ESTADOS ---
    map.addSource('estados-src', {
        type: 'geojson',
        data: datosEstadosGeo,
        promoteId: 'fid'
    });

    const colorLinea = modoOscuro ? '#aaaaaa' : '#0b6c9d';

    map.addLayer({
        id: 'estados-fill',
        type: 'fill',
        source: 'estados-src',
        paint: {
            'fill-color': colorLinea,
            'fill-opacity': ['case',
                ['boolean', ['feature-state', 'select'], false], 0.01,
                ['boolean', ['feature-state', 'hover'],  false], 0.15,
                0
            ]
        }
    });

    map.addLayer({
        id: 'estados-line',
        type: 'line',
        source: 'estados-src',
        paint: {
            'line-color': colorLinea,
            'line-width': ['case',
                ['boolean', ['feature-state', 'select'], false], 5,
                ['boolean', ['feature-state', 'hover'],  false], 3.5,
                4
            ],
            'line-opacity': ['case',
                ['boolean', ['feature-state', 'select'], false], 1,
                ['boolean', ['feature-state', 'hover'],  false], 0.9,
                0.4
            ]
        }
    });

    // --- CAPA DE ISÓCRONAS ---
    map.addSource('isocrona-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
    });
    // Orden: mayor al fondo, menor encima
    map.addLayer({
        id: 'isocrona-layer-180',
        type: 'fill',
        source: 'isocrona-src',
        filter: ['==', ['get', 'contour'], 59],
        paint: { 'fill-color': '#04efd1', 'fill-opacity': 0.20, 'fill-outline-color': 'rgba(0,0,0,1)' }
    });
    map.addLayer({
        id: 'isocrona-layer-120',
        type: 'fill',
        source: 'isocrona-src',
        filter: ['==', ['get', 'contour'], 30],
        paint: { 'fill-color': '#0684af', 'fill-opacity': 0.25, 'fill-outline-color': 'rgba(0,0,0,1)' }
    });
    map.addLayer({
        id: 'isocrona-layer-60',
        type: 'fill',
        source: 'isocrona-src',
        filter: ['==', ['get', 'contour'], 15],
        paint: { 'fill-color': '#002670', 'fill-opacity': 0.30, 'fill-outline-color': 'rgba(0,0,0,1)' }
    });
    // Capa manual: cualquier contorno que no sea 15/30/59
    map.addLayer({
        id: 'isocrona-layer-manual',
        type: 'fill',
        source: 'isocrona-src',
        filter: ['!', ['any',
            ['==', ['get', 'contour'], 15],
            ['==', ['get', 'contour'], 30],
            ['==', ['get', 'contour'], 59]
        ]],
        paint: { 'fill-color': '#aa84d1', 'fill-opacity': 0.5, 'fill-outline-color': 'rgba(0,0,0,0)' }
    });

    // --- CAPA DE RUTA ---
    map.addSource('ruta-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
    });
    map.addLayer({
        id: 'ruta-layer',
        type: 'line',
        source: 'ruta-src',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#00d4ff', 'line-width': 6, 'line-opacity': 0.9 }
    });

    // --- CAPAS DE CONEXIONES (Unidades Cercanas) ---
    map.addSource('lineas-cercanas-source', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
    });
    // Brillo exterior
    map.addLayer({
        id: 'lineas-cercanas-glow',
        type: 'line',
        source: 'lineas-cercanas-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#00ffff', 'line-width': 7, 'line-opacity': 0.1 }
    });
    // Neón intermedio
    map.addLayer({
        id: 'lineas-cercanas-neon',
        type: 'line',
        source: 'lineas-cercanas-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#00ffff', 'line-width': 3, 'line-opacity': 0.4 }
    });
    // Línea principal (interior)
    map.addLayer({
        id: 'lineas-cercanas-main',
        type: 'line',
        source: 'lineas-cercanas-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#e0ffff', 'line-width': 1, 'line-opacity': 0.9 }
    });
    // Resaltado al seleccionar (controlado por feature-state)
    map.addLayer({
        id: 'lineas-cercanas-highlight',
        type: 'line',
        source: 'lineas-cercanas-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
            'line-color': '#ffffff',
            'line-width': 4,
            'line-opacity': ['case', ['boolean', ['feature-state', 'seleccionada'], false], 1, 0]
        }
    });
    // Hitbox invisible para facilitar el clic en líneas delgadas
    map.addLayer({
        id: 'lineas-cercanas-hitbox',
        type: 'line',
        source: 'lineas-cercanas-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-width': 15, 'line-opacity': 0 }
    });

    // --- ETIQUETAS DE TIEMPO (Unidades Cercanas) ---
    map.addSource('puntos-cercanos-source', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
    });
    map.addLayer({
        id: 'tiempo-viaje-labels',
        type: 'symbol',
        source: 'puntos-cercanos-source',
        layout: {
            'text-field': ['get', 'tiempoFormateado'],
            'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'],
            'text-size': 12,
            'text-anchor': 'top',
            'text-offset': [0, 0.6],
            'text-allow-overlap': false,
            'visibility': 'none'
        },
        paint: {
            'text-color': '#00ffff',
            'text-halo-color': 'rgba(0,0,0,0.8)',
            'text-halo-width': 1.5
        }
    });

    // --- CAPA DE ETIQUETAS DE HOSPITALES ---
    map.addSource('pines-labels-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
    });
    map.addLayer({
        id: 'pines-labels',
        type: 'symbol',
        source: 'pines-labels-src',
        layout: {
            'text-field': ['get', 'nombre'],
            'text-font': ['Open Sans Semibold', 'Arial Unicode MS Bold'],
            'text-size': 12,
            'text-anchor': 'bottom',
            'text-offset': [0, -5],
            'text-allow-overlap': false,
            'visibility': 'none'
        },
        paint: {
            'text-color': '#1a202c',
            'text-halo-color': 'rgba(255,255,255,0.9)',
            'text-halo-width': 2
        }
    });

    // --- CAPA DE ETIQUETAS DE PRIMER NIVEL ---
    map.addSource('primer-nivel-labels-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
    });
    map.addLayer({
        id: 'primer-nivel-labels',
        type: 'symbol',
        source: 'primer-nivel-labels-src',
        layout: {
            'text-field': ['get', 'nombre'],
            'text-font': ['Open Sans Semibold', 'Arial Unicode MS Bold'],
            'text-size': 11,
            'text-anchor': 'bottom',
            'text-offset': [0, -3],
            'text-allow-overlap': false,
            'visibility': 'none'
        },
        paint: {
            'text-color': '#065f46',
            'text-halo-color': 'rgba(255,255,255,0.9)',
            'text-halo-width': 2
        }
    });

    // --- CAPA DE PUNTOS DE POBLACIÓN (AGEB) — se carga bajo demanda por estado ---
    map.addSource('ageb-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
    });

    map.addLayer({
        id: 'ageb-puntos',
        type: 'circle',
        source: 'ageb-src',
        layout: { visibility: 'none' },
        paint: {
            'circle-radius': [
                'interpolate', ['linear'], ['zoom'],
                5, 2,
                10, 5,
                14, 8
            ],
            'circle-color': '#04efd1',
            'circle-opacity': 0.6,
            'circle-stroke-width': 0.5,
            'circle-stroke-color': '#ffffff'
        }
    });

    // Los hospitales se renderizan como DOM pins en renderizarPines()
    // Event listeners de estados y AGEB — solo se registran una vez
    if (!listenersCapasConfigurados) {
        // Cursor y popup para puntos AGEB
        map.on('mouseenter', 'ageb-puntos', () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', 'ageb-puntos', () => { map.getCanvas().style.cursor = ''; });
        map.on('click', 'ageb-puntos', (e) => {
            if (!e.features.length) return;
            const p = e.features[0].properties;
            new mapboxgl.Popup({ closeButton: true, closeOnClick: true, offset: 8 })
                .setLngLat(e.lngLat)
                .setHTML(`
                    <div style="font-family:sans-serif; font-size:13px; min-width:180px;">
                        <div style="font-weight:700; margin-bottom:6px;">${p.MUNICIPIO}</div>
                        <div style="color:#666; font-size:11px; margin-bottom:8px;">AGEB: ${p.CVEGEO}</div>
                        <div>Población total: <b>${Number(p['POBLACIÓN TOTAL']).toLocaleString('es-MX')}</b></div>
                        <div>Derechohabiente: <b>${Number(p['POBLACIÓN DERECHOHABIENTE']).toLocaleString('es-MX')}</b></div>
                        <div>No derechohabiente: <b>${Number(p['POBLACIÓN NO DERECHOHABIENTE']).toLocaleString('es-MX')}</b></div>
                    </div>
                `)
                .addTo(map);
        });
        map.on('mousemove', 'estados-fill', (e) => {
            map.getCanvas().style.cursor = 'pointer';
            if (e.features.length > 0) {
                if (hoveredEstadoId !== null) {
                    map.setFeatureState({ source: 'estados-src', id: hoveredEstadoId }, { hover: false });
                }
                hoveredEstadoId = e.features[0].id;
                map.setFeatureState({ source: 'estados-src', id: hoveredEstadoId }, { hover: true });
            }
        });

        map.on('mouseleave', 'estados-fill', () => {
            map.getCanvas().style.cursor = '';
            if (hoveredEstadoId !== null) {
                map.setFeatureState({ source: 'estados-src', id: hoveredEstadoId }, { hover: false });
                hoveredEstadoId = null;
            }
        });

        map.on('click', 'estados-fill', (e) => {
            if (!e.features.length) return;
            const nomgeo     = e.features[0].properties.NOMGEO;
            const normNomgeo = normalizarEstado(nomgeo);
            const selectorEdo = document.getElementById('selector-estado');
            const opcion = Array.from(selectorEdo.options).find(opt =>
                normalizarEstado(opt.value) === normNomgeo
            );
            if (!opcion || !opcion.value) return;
            const nombreEstado = opcion.value;

            if (e.originalEvent.ctrlKey) {
                const idx = estadosSeleccionados.indexOf(nombreEstado);
                if (idx === -1) estadosSeleccionados.push(nombreEstado);
                else            estadosSeleccionados.splice(idx, 1);
            } else {
                estadosSeleccionados = [nombreEstado];
            }
            aplicarFiltros();
            actualizarUIEstados();
        });

        // --- CLICK EN LÍNEAS DE CONEXIÓN ---
        map.on('click', 'lineas-cercanas-hitbox', (e) => {
            e.stopPropagation();
            if (!e.features.length) return;

            const feat   = e.features[0];
            const featId = feat.id;
            const prop   = feat.properties;

            // Quitar resaltado anterior
            if (lineaSeleccionadaId !== null) {
                map.setFeatureState({ source: 'lineas-cercanas-source', id: lineaSeleccionadaId }, { seleccionada: false });
            }

            // Si es la misma línea → deseleccionar y cerrar popup
            if (lineaSeleccionadaId === featId) {
                lineaSeleccionadaId = null;
                if (lineaPopup) { lineaPopup.remove(); lineaPopup = null; }
                return;
            }

            // Nueva línea seleccionada
            lineaSeleccionadaId = featId;
            map.setFeatureState({ source: 'lineas-cercanas-source', id: lineaSeleccionadaId }, { seleccionada: true });

            const html = `<div style="font-family:'Segoe UI',sans-serif;padding:10px 12px;min-width:200px;">
                <div style="font-size:0.75rem;color:#718096;margin-bottom:4px;">ORIGEN</div>
                <div style="font-size:0.9rem;font-weight:bold;color:#1a202c;margin-bottom:8px;">${prop.origenNombre}</div>
                <div style="font-size:0.75rem;color:#718096;margin-bottom:4px;">DESTINO</div>
                <div style="font-size:0.9rem;font-weight:bold;color:#1a202c;margin-bottom:6px;">${prop.destinoNombre}</div>
                <div style="font-size:0.85rem;color:#718096;">Estado: ${prop.destinoEstado}</div>
                <div style="font-size:1rem;font-weight:bold;color:#6366f1;margin-top:6px;">${prop.tiempo}</div>
            </div>`;

            if (!lineaPopup) lineaPopup = new mapboxgl.Popup({ closeButton: true, closeOnClick: false, offset: 10 });
            lineaPopup.setLngLat(e.lngLat).setHTML(html).addTo(map);
            lineaPopup.once('close', () => {
                if (lineaSeleccionadaId !== null) {
                    map.setFeatureState({ source: 'lineas-cercanas-source', id: lineaSeleccionadaId }, { seleccionada: false });
                    lineaSeleccionadaId = null;
                }
            });
        });

        map.on('mouseenter', 'lineas-cercanas-hitbox', () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', 'lineas-cercanas-hitbox', () => { map.getCanvas().style.cursor = '';        });

        // Clic en punto libre del mapa para herramienta de unidades cercanas o isócronas desde punto X
        map.on('click', (e) => {
            const coords = [e.lngLat.lng, e.lngLat.lat];
            if (modoUnidadesCercanas) {
                calcularUnidadesCercanas(coords);
                return;
            }
            if (modoIsocronas && !tipoIsocronaEstandar) {
                // Limpiar marcador y popup anteriores
                if (marcadorOrigenIsocrona) { marcadorOrigenIsocrona.remove(); marcadorOrigenIsocrona = null; }
                if (popupOrigenIsocrona)    { popupOrigenIsocrona.remove();    popupOrigenIsocrona    = null; }

                // Marcador pulsante en el punto
                const elOrigen = document.createElement('div');
                elOrigen.className = 'marcador-origen-cercanas';
                marcadorOrigenIsocrona = new mapboxgl.Marker(elOrigen, { anchor: 'center' })
                    .setLngLat(coords)
                    .addTo(map);

                // Popup con coordenadas y botón copiar
                const lat = coords[1].toFixed(4);
                const lng = coords[0].toFixed(4);
                const coordStr = `${lat}, ${lng}`;
                popupOrigenIsocrona = new mapboxgl.Popup({ closeButton: true, closeOnClick: false, offset: 12 })
                    .setLngLat(coords)
                    .setHTML(`
                        <div style="font-family:'Segoe UI',sans-serif;padding:8px 10px;min-width:180px;">
                            <div style="font-size:0.78rem;color:#718096;margin-bottom:4px;">Punto seleccionado</div>
                            <div style="font-size:0.88rem;color:#1a202c;font-weight:600;margin-bottom:8px;">${coordStr}</div>
                            <button class="iso-coord-copiar" onclick="navigator.clipboard.writeText('${coordStr}').then(()=>{ this.textContent='¡Copiado!'; setTimeout(()=>{ this.textContent='Copiar coordenadas'; },1500); })">Copiar coordenadas</button>
                        </div>`)
                    .addTo(map);

                manejarClickIsocronas(coords, 'punto seleccionado');
                return;
            }
        });

        listenersCapasConfigurados = true;
    }

    // Restaurar los puntos visibles con los filtros activos
    aplicarFiltros();
}

// ─── MODO OSCURO / CLARO ──────────────────────────────────────────────────────

function toggleModo() {
    temaIdx    = (temaIdx + 1) % TEMAS.length;
    modoOscuro = TEMAS[temaIdx].oscuro;
    localStorage.setItem('temaIdx', temaIdx);
    map.setStyle(TEMAS[temaIdx].style);
    document.body.classList.toggle('modo-oscuro', modoOscuro);
    actualizarBtnModo();
}

function actualizarBtnTodosEstados() {
    const btn = document.getElementById('btn-todos-estados');
    if (!btn) return;
    btn.style.display = estadosSeleccionados.length > 0 ? 'block' : 'none';
}

function actualizarBtnModo() {
    const icon = document.querySelector('#btn-modo .menu-icono i');
    if (!icon) return;
    icon.setAttribute('data-lucide', TEMAS[temaIdx].icono);
    if (window.lucide) lucide.createIcons();
}

// Aplicar preferencia guardada al ícono y clase body al cargar la página
document.body.classList.toggle('modo-oscuro', modoOscuro);
// Renderizar íconos Lucide una vez que el DOM esté listo
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        if (window.lucide) lucide.createIcons();
        actualizarBtnModo();
    });
} else {
    if (window.lucide) lucide.createIcons();
    actualizarBtnModo();
}

// ─── FUNCIONES DE APOYO ───────────────────────────────────────────────────────

function generarFeatures(nodos) {
    return Object.keys(nodos).map(clues => ({
        'type': 'Feature',
        'geometry': { 'type': 'Point', 'coordinates': [nodos[clues].lon, nodos[clues].lat] },
        'properties': {
            'clues': clues,
            'nombre': nodos[clues].hospital,
            'estado': nodos[clues].estado
        }
    }));
}

function enriquecerFeaturesConStock(features) {
    const claveMed = document.getElementById('selector-medicamento').value;
    if (!claveMed) return features;
    const conStock = datosExistencias.filter(ex => ex.clave_cnis === claveMed);
    const mapaStock = {};
    conStock.forEach(ex => { mapaStock[ex.clues] = { existencia: ex.existencia, cobertura: ex.cobertura }; });
    return features
        .filter(f => mapaStock[f.properties.clues] !== undefined)
        .map(f => {
            f.properties.stockActual = mapaStock[f.properties.clues].existencia;
            f.properties.cobertura   = mapaStock[f.properties.clues].cobertura;
            f.properties.medNombre   = datosMedicamentos[claveMed];
            return f;
        });
}

function aplicarFiltros() {
    const claveMed = document.getElementById('selector-medicamento').value;

    if (!claveMed && estadosSeleccionados.length === 0) {
        sincronizarResaltadosEstados([]);
        limpiarPines();
        unidadesVisibles = [];
        document.getElementById('leyenda-semaforo').style.display = 'none';
        actualizarContador(null);
        actualizarBtnTodosEstados();
        document.getElementById('selector-estado').value = '';
        actualizarCapaAGEB();
        actualizarCapaPrimerNivel();
        if (modoRuta || origenRuta || destinoRuta) limpiarRuta(true);
        if (modoIsocronas)        desactivarModoIsocronas();
        if (modoUnidadesCercanas) desactivarModoCercanas();
        return;
    }

    let resultantes = generarFeatures(datosHospitales);
    resultantes = enriquecerFeaturesConStock(resultantes);

    if (estadosSeleccionados.length > 0) {
        resultantes = resultantes.filter(f => estadosSeleccionados.includes(f.properties.estado));
        fitBoundsEstados(estadosSeleccionados);
        sincronizarResaltadosEstados(estadosSeleccionados);
    } else {
        sincronizarResaltadosEstados([]);
        map.flyTo({ center: [-99.1332, 19.4326], zoom: 4.5, duration: 800 });
    }

    // Actualizar arreglo de unidades visibles para herramienta de cercanía
    unidadesVisibles = resultantes.map(f => ({
        clues:       f.properties.clues,
        nombre:      f.properties.nombre,
        estado:      f.properties.estado,
        coords:      f.geometry.coordinates,
        stockActual: f.properties.stockActual,
        cobertura:   f.properties.cobertura,
        medNombre:   f.properties.medNombre
    }));

    // Fusionar pines de la red activa con los del filtro de estado
    if (redCercanaActiva) {
        const pinesRedActualizados = enriquecerFeaturesConStock(datosPinesRed);
        const cluesEnRed = new Set(pinesRedActualizados.map(p => p.properties.clues));
        const resultantesSinDuplicados = resultantes.filter(r => !cluesEnRed.has(r.properties.clues));
        resultantes = [...pinesRedActualizados, ...resultantesSinDuplicados];
    }

    renderizarPines(resultantes);

    if (map.getLayer('pines-labels')) {
        map.setLayoutProperty('pines-labels', 'visibility', estadosSeleccionados.length > 0 ? 'visible' : 'none');
    }

    document.getElementById('leyenda-semaforo').style.display = claveMed ? 'block' : 'none';
    actualizarContador(resultantes);
    const selectorEdo = document.getElementById('selector-estado');
    selectorEdo.value = estadosSeleccionados.length === 1 ? estadosSeleccionados[0] : '';
    actualizarBtnTodosEstados();
    actualizarCapaAGEB();
    actualizarCapaPrimerNivel();
}

// ─── PIN MARKERS ──────────────────────────────────────────────────────────────

function colorSemaforoPins(cobertura) {
    if (cobertura === undefined || cobertura === null) return '#007cbf';
    if (cobertura < 0)    return '#4a5568';
    if (cobertura < 0.50) return '#e53e3e';
    if (cobertura < 0.75) return '#ecc94b';
    return '#38a169';
}

function crearPinSVG(colorBase, stock) {
    const stockTexto = stock !== undefined && stock !== null ? String(stock) : '';
    const fontSize   = stockTexto.length > 2 ? '22' : '28';
    return `<svg viewBox="0 0 100 120" width="52" height="65" style="display:block;cursor:pointer;">
      <path d="M50 5 C28 5 10 23 10 45 C10 72 50 115 50 115 L50 45 C50 23 50 5 50 5 Z" fill="${colorBase}" opacity="0.85"/>
      <path d="M50 5 C72 5 90 23 90 45 C90 72 50 115 50 115 L50 45 C50 23 50 5 50 5 Z" fill="${colorBase}"/>
      <circle cx="50" cy="45" r="25" fill="white"/>
      ${stockTexto ? `<text x="50" y="48" text-anchor="middle" dominant-baseline="middle" font-size="${fontSize}" font-family="Arial" font-weight="bold" fill="black">${stockTexto}</text>` : ''}
    </svg>`;
}

function limpiarPines() {
    marcadoresPines.forEach(m => m.remove());
    marcadoresPines = [];
    if (pinPopup) { pinPopup.remove(); }
    if (map.getSource('pines-labels-src')) {
        map.getSource('pines-labels-src').setData({ type: 'FeatureCollection', features: [] });
    }
}

function renderizarPines(features) {
    limpiarPines();
    if (map.getSource('pines-labels-src')) {
        map.getSource('pines-labels-src').setData({ type: 'FeatureCollection', features });
    }
    if (!pinPopup) pinPopup = new mapboxgl.Popup({ closeButton: true, closeOnClick: true, offset: [0, -50] });

    features.forEach(feature => {
        const prop   = feature.properties;
        const coords = feature.geometry.coordinates;
        const color  = colorSemaforoPins(prop.cobertura);

        const el = document.createElement('div');
        el.style.zIndex = '2';
        el.innerHTML = crearPinSVG(color, prop.stockActual);

        // Click para modo ruta / isócronas o para mostrar popup
        // Nota: modoUnidadesCercanas y modo isócrona desde punto X los captura map.on('click')
        el.addEventListener('click', (e) => {
            if (modoUnidadesCercanas) return; // dejar que el evento llegue al mapa
            if (modoIsocronas && !tipoIsocronaEstandar) return; // dejar que el evento llegue al mapa
            e.stopPropagation();
            if (modoRuta) { seleccionarHospitalRuta({ clues: prop.clues, nombre: prop.nombre, coords }); return; }
            if (modoIsocronas) { manejarClickIsocronas(coords, prop.nombre); return; }

            let stockHtml = '';
            if (prop.stockActual !== undefined && prop.stockActual !== null) {
                const coberturaTexto = prop.cobertura < 0 ? 'Sin demanda' : `${prop.cobertura} meses`;
                stockHtml = `<div style="border-top:1px solid #e2e8f0;margin-top:8px;padding-top:8px;">
                    <div style="font-size:0.8rem;color:#718096;margin-bottom:2px;">${prop.medNombre || ''}</div>
                    <div style="font-size:0.9rem;color:#2d3748;margin-bottom:2px;">Existencias: <strong>${prop.stockActual}</strong></div>
                    <div style="font-size:0.9rem;color:#2d3748;">Cobertura: <strong>${coberturaTexto}</strong></div>
                </div>`;
            }
            const html = `<div style="font-family:'Segoe UI',sans-serif;padding:10px 12px;min-width:220px;">
                <div style="font-size:1rem;font-weight:bold;color:#1a202c;margin-bottom:6px;line-height:1.3;">${prop.nombre}</div>
                <div style="font-size:0.85rem;color:#718096;">CLUES: ${prop.clues}</div>
                <div style="font-size:0.85rem;color:#718096;">Estado: ${prop.estado}</div>
                ${stockHtml}
            </div>`;
            pinPopup.setLngLat(coords).setHTML(html).addTo(map);
        });

        const marker = new mapboxgl.Marker(el, { anchor: 'bottom' })
            .setLngLat(coords)
            .addTo(map);
        marcadoresPines.push(marker);
    });
}

function actualizarContador(features) {
    const el = document.getElementById('contador');
    if (!el) return;

    // Sin filtro activo
    if (!features || estadosSeleccionados.length === 0) {
        el.textContent = 'Selecciona un estado para ver el conteo';
        return;
    }

    const fmt = n => n.toLocaleString('es-MX');

    // Contar hospitales por estado
    const hospPorEstado = {};
    features.forEach(f => {
        const edo = f.properties.estado;
        hospPorEstado[edo] = (hospPorEstado[edo] || 0) + 1;
    });

    // Contar primer nivel por estado (solo si la capa está activa y cacheada)
    const pnPorEstado = {};
    if (capaPrimerNivelActiva) {
        cvesDeEstadosSeleccionados().forEach(cve => {
            const feats = cachePrimerNivel.get(cve) || [];
            if (!feats.length) return;
            const edo = feats[0].properties.entidad;
            pnPorEstado[edo] = feats.length;
        });
    }

    const mostrarPN = capaPrimerNivelActiva && Object.keys(pnPorEstado).length > 0;

    // Construir tabla HTML
    let filas = estadosSeleccionados.map(nombre => {
        const hosp = hospPorEstado[nombre] || 0;
        const pn   = pnPorEstado[nombre]   || 0;
        const pnHtml = mostrarPN
            ? `<td class="contador-pn">${fmt(pn)}<span class="contador-label"> PN</span></td>`
            : '';
        return `<tr class="contador-fila">
            <td class="contador-estado">${nombre}</td>
            <td class="contador-hosp">${fmt(hosp)}<span class="contador-label"> H</span></td>
            ${pnHtml}
        </tr>`;
    }).join('');

    // Fila total (solo con 2+ estados)
    if (estadosSeleccionados.length > 1) {
        const totalHosp = features.length;
        const totalPN   = Object.values(pnPorEstado).reduce((a, b) => a + b, 0);
        const pnHtml = mostrarPN
            ? `<td class="contador-pn">${fmt(totalPN)}<span class="contador-label"> PN</span></td>`
            : '';
        filas += `<tr class="contador-fila contador-separador contador-total">
            <td class="contador-estado">Total</td>
            <td class="contador-hosp">${fmt(totalHosp)}<span class="contador-label"> H</span></td>
            ${pnHtml}
        </tr>`;
    }

    el.innerHTML = `<table class="contador-tabla">${filas}</table>`;
}

function actualizarSelectorEstados(claveMed) {
    const selectorEdo = document.getElementById('selector-estado');
    const seleccionActual = selectorEdo.value;

    let estadosFiltrados;
    if (claveMed) {
        const cluesConMed = new Set(
            datosExistencias.filter(ex => ex.clave_cnis === claveMed).map(ex => ex.clues)
        );
        estadosFiltrados = [...new Set(
            Object.entries(datosHospitales)
                .filter(([clues]) => cluesConMed.has(clues))
                .map(([, h]) => h.estado)
        )].sort();
    } else {
        estadosFiltrados = [...new Set(Object.values(datosHospitales).map(h => h.estado))].sort();
    }

    selectorEdo.innerHTML = '<option value="">Todos los estados</option>';
    estadosFiltrados.forEach(estado => {
        const option = document.createElement('option');
        option.value = estado;
        option.textContent = estado;
        if (estado === seleccionActual) option.selected = true;
        selectorEdo.appendChild(option);
    });

    if (seleccionActual && !estadosFiltrados.includes(seleccionActual)) {
        selectorEdo.value = '';
    }
}

function encontrarIdEstado(nombreEdo) {
    if (!datosEstadosGeo || !nombreEdo) return null;
    const norm = normalizarEstado(nombreEdo);
    const feature = datosEstadosGeo.features.find(f =>
        normalizarEstado(f.properties.NOMGEO) === norm
    );
    return feature ? feature.properties.fid : null;
}

function sincronizarResaltadosEstados(nombres) {
    selectedEstadoIds.forEach(id => {
        map.setFeatureState({ source: 'estados-src', id }, { select: false });
    });
    selectedEstadoIds = new Set();
    nombres.forEach(nombre => {
        const id = encontrarIdEstado(nombre);
        if (id !== null) {
            map.setFeatureState({ source: 'estados-src', id }, { select: true });
            selectedEstadoIds.add(id);
        }
    });
}

function fitBoundsEstados(nombres) {
    if (nombres.length === 0) return;
    if (nombres.length === 1) { fitBoundsEstado(nombres[0]); return; }
    if (!datosEstadosGeo) return;
    let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
    nombres.forEach(nombre => {
        const norm = normalizarEstado(nombre);
        const feat = datosEstadosGeo.features.find(f => normalizarEstado(f.properties.NOMGEO) === norm);
        if (!feat) return;
        const procesarAnillo = ring => ring.forEach(([lng, lat]) => {
            if (lng < minLng) minLng = lng; if (lat < minLat) minLat = lat;
            if (lng > maxLng) maxLng = lng; if (lat > maxLat) maxLat = lat;
        });
        if (feat.geometry.type === 'MultiPolygon') feat.geometry.coordinates.forEach(p => p.forEach(procesarAnillo));
        else feat.geometry.coordinates.forEach(procesarAnillo);
    });
    if (minLng !== Infinity) map.fitBounds([[minLng, minLat], [maxLng, maxLat]], { padding: 60, pitch: 50, duration: 1000 });
}

function actualizarUIEstados() {
    const contenedor  = document.getElementById('etiquetas-estados-seleccionados');
    const flotantes   = document.getElementById('pills-flotantes');

    [contenedor, flotantes].forEach(cont => {
        if (!cont) return;
        cont.innerHTML = '';
        estadosSeleccionados.forEach(nombre => {
            const tag = document.createElement('span');
            tag.className = 'etiqueta-estado';
            tag.innerHTML = `${nombre} <button class="etiqueta-cerrar" title="Quitar">&times;</button>`;
            tag.querySelector('.etiqueta-cerrar').addEventListener('click', () => {
                estadosSeleccionados = estadosSeleccionados.filter(e => e !== nombre);
                aplicarFiltros();
                actualizarUIEstados();
            });
            cont.appendChild(tag);
        });
    });
}

function normalizarEstado(str) {
    return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
}

function fitBoundsEstado(nombreEstado) {
    if (!datosEstadosGeo) return;
    const norm = normalizarEstado(nombreEstado);
    const feature = datosEstadosGeo.features.find(f =>
        normalizarEstado(f.properties.NOMGEO) === norm
    );
    if (!feature) return;

    let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
    const procesarAnillo = (ring) => {
        ring.forEach(([lng, lat]) => {
            if (lng < minLng) minLng = lng;
            if (lat < minLat) minLat = lat;
            if (lng > maxLng) maxLng = lng;
            if (lat > maxLat) maxLat = lat;
        });
    };

    if (feature.geometry.type === 'MultiPolygon') {
        feature.geometry.coordinates.forEach(polygon => polygon.forEach(procesarAnillo));
    } else if (feature.geometry.type === 'Polygon') {
        feature.geometry.coordinates.forEach(procesarAnillo);
    }

    map.fitBounds([[minLng, minLat], [maxLng, maxLat]], { padding: 60, pitch: 50, duration: 1000 });
}

// ─── ROUTING ──────────────────────────────────────────────────────────────────

function toggleModoRuta() {
    if (!modoRuta && estadosSeleccionados.length === 0) {
        mostrarToastCapas('Selecciona un estado primero');
        return;
    }
    if (modoRuta) desactivarModoRuta();
    else activarModoRuta();
}

function activarModoRuta() {
    if (modoIsocronas)       desactivarModoIsocronas();
    if (modoUnidadesCercanas) desactivarModoCercanas();
    modoRuta = true;
    limpiarRuta(false);
    document.getElementById('panel-ruta').style.display = 'block';
    document.getElementById('btn-ruta').classList.add('activo');
    document.getElementById('panel-menu-derecho').classList.remove('visible');
    expandirResultados();
    actualizarPanelRuta();
}

function desactivarModoRuta() {
    modoRuta = false;
    limpiarRuta(false);
    document.getElementById('panel-ruta').style.display = 'none';
    document.getElementById('btn-ruta').classList.remove('activo');
    document.getElementById('ruta-estado').classList.remove('waiting-click');
}

function seleccionarHospitalRuta(hospital) {
    if (!origenRuta) {
        origenRuta = hospital;
        if (marcadorOrigen) marcadorOrigen.remove();
        marcadorOrigen = new mapboxgl.Marker({ color: '#48bb78' })
            .setLngLat(hospital.coords).addTo(map);
        marcadorOrigen.getElement().style.zIndex = '1';
    } else if (!destinoRuta) {
        // Validar que origen y destino sean distintos
        if (hospital.clues === origenRuta.clues) {
            const elErr = document.getElementById('ruta-estado');
            elErr.textContent = 'El origen y el destino no pueden ser el mismo hospital.';
            elErr.classList.remove('waiting-click');
            return;
        }
        destinoRuta = hospital;
        if (marcadorDestino) marcadorDestino.remove();
        marcadorDestino = new mapboxgl.Marker({ color: '#fc8181' })
            .setLngLat(hospital.coords).addTo(map);
        marcadorDestino.getElement().style.zIndex = '1';
        // Debounce: esperar 500ms antes de disparar la petición
        clearTimeout(rutaDebounceTimer);
        rutaDebounceTimer = setTimeout(calcularRuta, 500);
    } else {
        // Tercer clic: reinicia selección con nuevo origen
        limpiarRuta(false);
        origenRuta = hospital;
        marcadorOrigen = new mapboxgl.Marker({ color: '#48bb78' })
            .setLngLat(hospital.coords).addTo(map);
        marcadorOrigen.getElement().style.zIndex = '1';
    }
    actualizarPanelRuta();
}

async function calcularRuta() {
    if (!origenRuta || !destinoRuta) return;

    // Límite de peticiones por sesión
    if (contadorPeticionesRuta >= MAX_PETICIONES_RUTA) {
        const elLim = document.getElementById('ruta-estado');
        elLim.textContent = `Límite de ${MAX_PETICIONES_RUTA} cálculos por sesión alcanzado. Recarga la página para continuar.`;
        elLim.classList.remove('waiting-click');
        return;
    }
    contadorPeticionesRuta++;

    const [lon1, lat1] = origenRuta.coords;
    const [lon2, lat2] = destinoRuta.coords;
    const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${lon1},${lat1};${lon2},${lat2}?geometries=geojson&language=es&access_token=${mapboxgl.accessToken}`;

    const elRuta = document.getElementById('ruta-estado');
    elRuta.textContent = 'Calculando ruta...';
    elRuta.classList.remove('waiting-click');

    try {
        const res  = await fetch(url);
        const data = await res.json();

        if (!data.routes || !data.routes.length) {
            document.getElementById('ruta-estado').textContent = 'No se encontró ruta entre estos puntos.';
            document.getElementById('ruta-estado').classList.remove('waiting-click');
            return;
        }

        const ruta = data.routes[0];
        const distanciaKm = (ruta.distance / 1000).toFixed(1);
        const totalMin    = Math.round(ruta.duration / 60);
        const horas       = Math.floor(totalMin / 60);
        const minutos     = totalMin % 60;
        const tiempoTexto = horas > 0 ? `${horas}h ${minutos}min` : `${minutos} min`;

        map.getSource('ruta-src').setData({ type: 'Feature', geometry: ruta.geometry });

        document.getElementById('ruta-distancia').textContent = `${distanciaKm} km`;
        document.getElementById('ruta-tiempo').textContent    = tiempoTexto;
        document.getElementById('ruta-info').style.display    = 'block';
        actualizarPanelRuta();

        // Ajustar vista para mostrar toda la ruta
        const coords  = ruta.geometry.coordinates;
        const bounds  = coords.reduce((b, c) => b.extend(c), new mapboxgl.LngLatBounds(coords[0], coords[0]));
        map.fitBounds(bounds, { padding: 80, pitch: 30, duration: 1000 });

    } catch (err) {
        console.error('Error calculando ruta:', err);
        document.getElementById('ruta-estado').textContent = 'Error al calcular la ruta.';
        document.getElementById('ruta-estado').classList.remove('waiting-click');
    }
}

function limpiarRuta(ocultarPanel = false) {
    clearTimeout(rutaDebounceTimer);
    origenRuta  = null;
    destinoRuta = null;
    if (marcadorOrigen)  { marcadorOrigen.remove();  marcadorOrigen  = null; }
    if (marcadorDestino) { marcadorDestino.remove(); marcadorDestino = null; }
    const src = map.getSource('ruta-src');
    if (src) src.setData({ type: 'FeatureCollection', features: [] });
    document.getElementById('ruta-info').style.display = 'none';
    if (ocultarPanel) {
        modoRuta = false;
        document.getElementById('panel-ruta').style.display = 'none';
        document.getElementById('btn-ruta').classList.remove('activo');
    } else if (modoRuta) {
        actualizarPanelRuta();
    }
}

function actualizarPanelRuta() {
    const el = document.getElementById('ruta-estado');
    if (!el) return;
    if (!origenRuta) {
        el.textContent = 'Haz clic en un hospital de origen.';
        el.classList.add('waiting-click');
    } else if (!destinoRuta) {
        el.textContent = `Origen: ${origenRuta.nombre}. Ahora selecciona el destino.`;
        el.classList.add('waiting-click');
    } else {
        el.textContent = `${origenRuta.nombre} → ${destinoRuta.nombre}`;
        el.classList.remove('waiting-click');
    }
}

// ─── ISÓCRONAS ────────────────────────────────────────────────────────────────

function toggleModoIsocronas() {
    if (!modoIsocronas && estadosSeleccionados.length === 0) {
        mostrarToastCapas('Selecciona un estado primero');
        return;
    }
    if (modoIsocronas) desactivarModoIsocronas();
    else activarModoIsocronas();
}

function activarModoIsocronas() {
    if (modoRuta)            desactivarModoRuta();
    if (modoUnidadesCercanas) desactivarModoCercanas();
    modoIsocronas = true;
    document.getElementById('panel-isocronas').style.display = 'block';
    document.getElementById('btn-isocronas').classList.add('activo');
    document.getElementById('panel-menu-derecho').classList.remove('visible');
    expandirResultados();
    const isoEl = document.getElementById('isocrona-estado');
    isoEl.textContent = tipoIsocronaEstandar ? 'Haz clic en una unidad médica.' : 'Haz clic en cualquier punto del mapa.';
    isoEl.classList.add('waiting-click');
    // Activar capa AGEB automáticamente al abrir Isócronas
    if (!capaAGEBActiva && estadosSeleccionados.length > 0) {
        capaAGEBActiva = true;
        actualizarCapaAGEB();
        actualizarToggleAGEB();
    }
}

function expandirResultados() {
    const panel = document.getElementById('panel-resultados');
    if (panel.classList.contains('colapsado')) {
        panel.classList.remove('colapsado');
        document.getElementById('btn-toggle-resultados').textContent = '▲';
    }
}

function desactivarModoIsocronas() {
    modoIsocronas = false;
    limpiarIsocronas();
    document.getElementById('panel-isocronas').style.display = 'none';
    document.getElementById('btn-isocronas').classList.remove('activo');
    document.getElementById('isocrona-estado').classList.remove('waiting-click');
}

function setTipoIsocrona(esEstandar) {
    tipoIsocronaEstandar = esEstandar;
    document.getElementById('btn-tipo-estandar').classList.toggle('activo', esEstandar);
    document.getElementById('btn-tipo-manual').classList.toggle('activo', !esEstandar);
    const isoTipoEl = document.getElementById('isocrona-estado');
    isoTipoEl.textContent = esEstandar ? 'Haz clic en una unidad médica.' : 'Haz clic en cualquier punto del mapa.';
    isoTipoEl.classList.add('waiting-click');
    limpiarIsocronas();
}

function manejarClickIsocronas(coords, nombreOrigen) {
    clearTimeout(isocrona_debounceTimer);
    isocrona_debounceTimer = setTimeout(() => calcularIsocronas(coords, nombreOrigen), 500);
}

async function calcularIsocronas(coords, nombreHospital) {
    if (contadorPeticionesRuta >= MAX_PETICIONES_RUTA) {
        const elLimIso = document.getElementById('isocrona-estado');
        elLimIso.textContent = `Límite de ${MAX_PETICIONES_RUTA} peticiones por sesión alcanzado.`;
        elLimIso.classList.remove('waiting-click');
        return;
    }
    contadorPeticionesRuta++;

    const [lon, lat] = coords;
    const tiempos = '15,30,59';

    const isoCalcEl = document.getElementById('isocrona-estado');
    isoCalcEl.textContent = 'Generando isócronas...';
    isoCalcEl.classList.remove('waiting-click');

    const url = `https://api.mapbox.com/isochrone/v1/mapbox/driving/${lon},${lat}` +
                `?contours_minutes=${tiempos}&polygons=true&denoise=0&generalize=0&access_token=${mapboxgl.accessToken}`;
    try {
        const res  = await fetch(url);
        const data = await res.json();

        if (!data.features || !data.features.length) {
            document.getElementById('isocrona-estado').textContent = 'No se pudo generar la isócrona.';
            document.getElementById('isocrona-estado').classList.remove('waiting-click');
            return;
        }

        map.getSource('isocrona-src').setData(data);
        calcularPoblacionEnIsocrona(data);
        const isoResEl = document.getElementById('isocrona-estado');
        isoResEl.textContent = `Isócronas desde: ${nombreHospital}`;
        isoResEl.classList.remove('waiting-click');

        // Zoom al área cubierta por las isócronas
        const allCoords = data.features.flatMap(f => f.geometry.coordinates[0]);
        const isoBounds = allCoords.reduce(
            (b, c) => b.extend(c),
            new mapboxgl.LngLatBounds(allCoords[0], allCoords[0])
        );
        map.fitBounds(isoBounds, { padding: 60, pitch: 30, duration: 1000 });

    } catch (err) {
        console.error('Error generando isócronas:', err);
        document.getElementById('isocrona-estado').textContent = 'Error al generar la isócrona.';
        document.getElementById('isocrona-estado').classList.remove('waiting-click');
    }
}

function limpiarIsocronas() {
    clearTimeout(isocrona_debounceTimer);
    if (marcadorOrigenIsocrona) { marcadorOrigenIsocrona.remove(); marcadorOrigenIsocrona = null; }
    if (popupOrigenIsocrona)    { popupOrigenIsocrona.remove();    popupOrigenIsocrona    = null; }
    const src = map.getSource('isocrona-src');
    if (src) src.setData({ type: 'FeatureCollection', features: [] });
    const pobEl = document.getElementById('panel-poblacion-isocrona');
    if (pobEl) pobEl.style.display = 'none';
    if (modoIsocronas) {
        const isoLimpEl = document.getElementById('isocrona-estado');
        isoLimpEl.textContent = tipoIsocronaEstandar ? 'Haz clic en una unidad médica.' : 'Haz clic en cualquier punto del mapa.';
        isoLimpEl.classList.add('waiting-click');
    }
}

// ─── POBLACIÓN EN ISÓCRONA ────────────────────────────────────────────────────

function calcularPoblacionEnIsocrona(isoData) {
    if (!datosAGEB || !isoData.features || !isoData.features.length) return;

    // Seleccionar el polígono de mayor tiempo (59 min en modo estándar, manual en modo manual)
    const poligono = isoData.features.reduce((max, f) =>
        f.properties.contour > (max ? max.properties.contour : -1) ? f : max, null);
    if (!poligono || !poligono.geometry) return;

    // Anillo exterior del polígono (Mapbox devuelve Polygon con polygons=true)
    const anillo = poligono.geometry.coordinates[0];

    function puntoEnPoligono(lon, lat) {
        let dentro = false;
        for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
            const xi = anillo[i][0], yi = anillo[i][1];
            const xj = anillo[j][0], yj = anillo[j][1];
            if ((yi > lat) !== (yj > lat) &&
                lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
                dentro = !dentro;
            }
        }
        return dentro;
    }

    let total = 0, derecho = 0, noDerecho = 0;
    datosAGEB.features.forEach(f => {
        const [lon, lat] = f.geometry.coordinates;
        if (puntoEnPoligono(lon, lat)) {
            total     += f.properties['POBLACIÓN TOTAL']                  || 0;
            derecho   += f.properties['POBLACIÓN DERECHOHABIENTE']        || 0;
            noDerecho += f.properties['POBLACIÓN NO DERECHOHABIENTE']     || 0;
        }
    });

    const fmt = n => Math.round(n).toLocaleString('es-MX');
    const minutos = 59;
    document.getElementById('iso-pob-titulo').textContent    = `Población en zona de ${minutos} min`;
    document.getElementById('iso-pob-total').textContent     = fmt(total);
    document.getElementById('iso-pob-derecho').textContent   = fmt(derecho);
    document.getElementById('iso-pob-noderecho').textContent = fmt(noDerecho);
    document.getElementById('panel-poblacion-isocrona').style.display = '';
}

// ─── CAPA AGEB POR ESTADO (carga diferida) ───────────────────────────────────

function cvesDeEstadosSeleccionados() {
    if (!datosEstadosGeo) return [];
    return estadosSeleccionados.map(nombre => {
        const norm = normalizarEstado(nombre);
        const feat = datosEstadosGeo.features.find(f =>
            normalizarEstado(f.properties.NOMGEO) === norm);
        return feat ? feat.properties.CVE_ENT : null;
    }).filter(Boolean);
}

async function actualizarCapaAGEB() {
    const src = map.getSource('ageb-src');
    if (!src) return;

    // Ocultar si la capa está desactivada o no hay estados seleccionados
    if (!capaAGEBActiva || estadosSeleccionados.length === 0) {
        src.setData({ type: 'FeatureCollection', features: [] });
        map.setLayoutProperty('ageb-puntos', 'visibility', 'none');
        datosAGEB = null;
        return;
    }

    const cves = cvesDeEstadosSeleccionados();
    if (!cves.length) return;

    // Cargar archivos no cacheados en paralelo
    await Promise.all(cves.map(async cve => {
        if (cacheAGEB.has(cve)) return;
        try {
            const res = await fetch(`./data/AGEB/CVE_ENT_${cve}.geojson`);
            if (!res.ok) { cacheAGEB.set(cve, []); return; }
            const raw = await res.json();
            cacheAGEB.set(cve, raw.features.map(f => ({
                type: 'Feature',
                properties: f.properties,
                geometry: { type: 'Point', coordinates: [f.properties.x, f.properties.y] }
            })));
        } catch (e) {
            console.warn(`No se pudo cargar AGEB CVE_ENT_${cve}:`, e);
            cacheAGEB.set(cve, []);
        }
    }));

    const features = cves.flatMap(cve => cacheAGEB.get(cve) || []);
    datosAGEB = { type: 'FeatureCollection', features };
    src.setData(datosAGEB);
    map.setLayoutProperty('ageb-puntos', 'visibility', 'visible');
}

function toggleCapaAGEB() {
    if (!capaAGEBActiva) {
        if (estadosSeleccionados.length === 0) {
            mostrarToastCapas('Selecciona un estado primero');
            return;
        }
        capaAGEBActiva = true;
    } else {
        capaAGEBActiva = false;
    }
    actualizarCapaAGEB();
    actualizarToggleAGEB();
}

function actualizarToggleAGEB() {
    const toggle = document.getElementById('toggle-ageb');
    if (toggle) toggle.classList.toggle('activo', capaAGEBActiva);
}

function mostrarToastCapas(msg) {
    const toast = document.getElementById('toast-capas');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.remove('visible');
    void toast.offsetWidth; // forzar reflow para reiniciar animación
    toast.classList.add('visible');
}

// ─── CAPA PRIMER NIVEL (carga diferida) ──────────────────────────────────────

async function actualizarCapaPrimerNivel() {
    if (!capaPrimerNivelActiva || estadosSeleccionados.length === 0) {
        limpiarPinesPrimerNivel();
        return;
    }

    const cves = cvesDeEstadosSeleccionados();
    if (!cves.length) return;

    await Promise.all(cves.map(async cve => {
        if (cachePrimerNivel.has(cve)) return;
        try {
            const res = await fetch(`./data/primer_nivel/CVE_ENT_${cve}.geojson`);
            if (!res.ok) { cachePrimerNivel.set(cve, []); return; }
            const raw = await res.json();
            cachePrimerNivel.set(cve, raw.features);
        } catch (e) {
            console.warn(`No se pudo cargar Primer Nivel CVE_ENT_${cve}:`, e);
            cachePrimerNivel.set(cve, []);
        }
    }));

    const features = cves.flatMap(cve => cachePrimerNivel.get(cve) || []);
    renderizarPinesPrimerNivel(features);
    // Refrescar contador con el nuevo desglose de primer nivel
    actualizarContador(unidadesVisibles.map(u => ({ properties: { estado: u.estado } })));
}

function toggleCapaPrimerNivel() {
    if (!capaPrimerNivelActiva) {
        if (estadosSeleccionados.length === 0) {
            mostrarToastCapas('Selecciona un estado primero');
            return;
        }
        capaPrimerNivelActiva = true;
    } else {
        capaPrimerNivelActiva = false;
    }
    actualizarCapaPrimerNivel();
    actualizarTogglePrimerNivel();
    actualizarContador(unidadesVisibles.map(u => ({ properties: { estado: u.estado } })));
}

function actualizarTogglePrimerNivel() {
    const toggle = document.getElementById('toggle-primer-nivel');
    if (toggle) toggle.classList.toggle('activo', capaPrimerNivelActiva);
}

function limpiarPinesPrimerNivel() {
    marcadoresPrimerNivel.forEach(m => m.remove());
    marcadoresPrimerNivel = [];
    if (popupPrimerNivel) { popupPrimerNivel.remove(); popupPrimerNivel = null; }
    const src = map.getSource('primer-nivel-labels-src');
    if (src) src.setData({ type: 'FeatureCollection', features: [] });
    if (map.getLayer('primer-nivel-labels')) {
        map.setLayoutProperty('primer-nivel-labels', 'visibility', 'none');
    }
}

function renderizarPinesPrimerNivel(features) {
    limpiarPinesPrimerNivel();
    if (!features.length) return;

    const COLOR_PN = '#10b981';
    const pinSVG = `<svg viewBox="0 0 100 120" width="26" height="33" style="display:block;cursor:pointer;">
      <path d="M50 5 C28 5 10 23 10 45 C10 72 50 115 50 115 L50 45 C50 23 50 5 50 5 Z" fill="${COLOR_PN}" opacity="0.85"/>
      <path d="M50 5 C72 5 90 23 90 45 C90 72 50 115 50 115 L50 45 C50 23 50 5 50 5 Z" fill="${COLOR_PN}"/>
      <circle cx="50" cy="45" r="25" fill="white"/>
    </svg>`;

    // Actualizar capa de etiquetas
    const labelFeatures = features.map(f => ({
        type: 'Feature',
        geometry: f.geometry,
        properties: { nombre: f.properties.nombre }
    }));
    const src = map.getSource('primer-nivel-labels-src');
    if (src) {
        src.setData({ type: 'FeatureCollection', features: labelFeatures });
        map.setLayoutProperty('primer-nivel-labels', 'visibility',
            estadosSeleccionados.length > 0 ? 'visible' : 'none');
    }

    if (!popupPrimerNivel) {
        popupPrimerNivel = new mapboxgl.Popup({ closeButton: true, closeOnClick: true, offset: [0, -50] });
    }

    features.forEach(feature => {
        const p      = feature.properties;
        const coords = feature.geometry.coordinates;

        const el = document.createElement('div');
        el.style.zIndex = '1';
        el.innerHTML = pinSVG;

        el.addEventListener('click', (e) => {
            if (modoUnidadesCercanas) return; // dejar que el evento llegue al mapa
            if (modoIsocronas && !tipoIsocronaEstandar) return; // dejar que el evento llegue al mapa
            e.stopPropagation();
            const html = `<div style="font-family:'Segoe UI',sans-serif;padding:10px 12px;min-width:220px;">
                <div style="font-size:1rem;font-weight:bold;color:#1a202c;margin-bottom:6px;line-height:1.3;">${p.nombre}</div>
                <div style="font-size:0.85rem;color:#718096;">CLUES: ${p.clues}</div>
                <div style="font-size:0.85rem;color:#718096;">Tipología: ${p.tipologia || '—'}</div>
                <div style="font-size:0.85rem;color:#718096;">Estatus: ${p.estatus || '—'}</div>
            </div>`;
            popupPrimerNivel.setLngLat(coords).setHTML(html).addTo(map);
        });

        const marker = new mapboxgl.Marker(el, { anchor: 'bottom' })
            .setLngLat(coords)
            .addTo(map);
        marcadoresPrimerNivel.push(marker);
    });
}

// ─── HERRAMIENTA: UNIDADES CERCANAS (Matrix API) ──────────────────────────────

let modoUnidadesCercanas = false;

function toggleModoCercanas() {
    if (!modoUnidadesCercanas && estadosSeleccionados.length === 0) {
        mostrarToastCapas('Selecciona un estado primero');
        return;
    }
    if (modoUnidadesCercanas) desactivarModoCercanas();
    else activarModoCercanas();
}

function activarModoCercanas() {
    if (modoRuta) desactivarModoRuta();
    if (modoIsocronas) desactivarModoIsocronas();
    modoUnidadesCercanas = true;
    // Limpiar resultados del ciclo anterior
    document.getElementById('cercanas-lista').innerHTML = '';
    document.getElementById('panel-cercanas').style.display = 'block';
    document.getElementById('btn-cercanas').classList.add('activo');
    document.getElementById('panel-menu-derecho').classList.remove('visible');
    expandirResultados();
    const el = document.getElementById('cercanas-estado');
    el.textContent = 'Haz clic en cualquier punto del mapa.';
    el.classList.add('waiting-click');
}

function limpiarResaltadoOrigen() {
    if (pinOrigenCercanas) {
        pinOrigenCercanas.classList.remove('pin-origen-cercanas');
        pinOrigenCercanas = null;
    }
    if (marcadorOrigenCercanas) {
        marcadorOrigenCercanas.remove();
        marcadorOrigenCercanas = null;
    }
}

function limpiarLineasCercanas() {
    if (lineaPopup) { lineaPopup.remove(); lineaPopup = null; }
    if (lineaSeleccionadaId !== null) {
        if (map.getSource('lineas-cercanas-source')) {
            map.setFeatureState({ source: 'lineas-cercanas-source', id: lineaSeleccionadaId }, { seleccionada: false });
        }
        lineaSeleccionadaId = null;
    }
    if (map.getSource('lineas-cercanas-source')) {
        map.getSource('lineas-cercanas-source').setData({ type: 'FeatureCollection', features: [] });
    }
}

function desactivarModoCercanas() {
    modoUnidadesCercanas = false;
    limpiarLineasCercanas();
    limpiarResaltadoOrigen();
    document.getElementById('panel-cercanas').style.display = 'none';
    document.getElementById('btn-cercanas').classList.remove('activo');
    document.getElementById('cercanas-estado').classList.remove('waiting-click');
    document.getElementById('cercanas-lista').innerHTML = '';
    redCercanaActiva = false;
    datosPinesRed    = [];
    // Limpiar etiquetas de tiempo
    if (map.getSource('puntos-cercanos-source')) {
        map.getSource('puntos-cercanos-source').setData({ type: 'FeatureCollection', features: [] });
    }
    if (map.getLayer('tiempo-viaje-labels')) {
        map.setLayoutProperty('tiempo-viaje-labels', 'visibility', 'none');
    }
}
let contadorPeticionesMatrix = 0;
const MAX_PETICIONES_MATRIX = 30;
const MAX_DESTINOS_MATRIX   = 24;   // límite de la Matrix API (1 origen + 24 destinos = 25 coords)

function distanciaEuclidea([lon1, lat1], [lon2, lat2]) {
    const dx = lon1 - lon2;
    const dy = lat1 - lat2;
    return Math.sqrt(dx * dx + dy * dy);
}

async function calcularUnidadesCercanas(clickCoords) {
    if (contadorPeticionesMatrix >= MAX_PETICIONES_MATRIX) {
        const el = document.getElementById('cercanas-estado');
        if (el) {
            el.textContent = `Límite de ${MAX_PETICIONES_MATRIX} consultas por sesión alcanzado. Recarga la página para continuar.`;
            el.classList.remove('waiting-click');
        }
        return;
    }

    // 1. Pool combinado: hospitales visibles + unidades de primer nivel (carga lazy si no están en cache)
    const cves = cvesDeEstadosSeleccionados();
    await Promise.all(cves.map(async cve => {
        if (cachePrimerNivel.has(cve)) return;
        try {
            const res = await fetch(`./data/primer_nivel/CVE_ENT_${cve}.geojson`);
            if (!res.ok) { cachePrimerNivel.set(cve, []); return; }
            const raw = await res.json();
            cachePrimerNivel.set(cve, raw.features);
        } catch {
            cachePrimerNivel.set(cve, []);
        }
    }));

    const unidadesPrimerNivel = cves.flatMap(cve => (cachePrimerNivel.get(cve) || []).map(f => ({
        clues:     f.properties.clues,
        nombre:    f.properties.nombre,
        estado:    f.properties.entidad,
        coords:    f.geometry.coordinates,
        tipologia: f.properties.tipologia,
        estatus:   f.properties.estatus,
        tipo:      'primer_nivel'
    })));
    const unidadesHospitales = unidadesVisibles.map(u => ({ ...u, tipo: 'hospital' }));
    const poolTotal = [...unidadesHospitales, ...unidadesPrimerNivel];

    if (!poolTotal.length) return;

    // 2. Ordenar por distancia euclídea y tomar las más cercanas
    const candidatas = poolTotal
        .map(u => ({ ...u, distEuclid: distanciaEuclidea(clickCoords, u.coords) }))
        .sort((a, b) => a.distEuclid - b.distEuclid)
        .slice(0, MAX_DESTINOS_MATRIX);

    // 2. Construir string de coordenadas: punto de clic + candidatas
    const coordsStr = [clickCoords, ...candidatas.map(u => u.coords)]
        .map(([lon, lat]) => `${lon},${lat}`)
        .join(';');

    const elEstado = document.getElementById('cercanas-estado');
    if (elEstado) {
        elEstado.textContent = `Calculando rutas para ${candidatas.length} unidades...`;
        elEstado.classList.add('waiting-click');
    }

    contadorPeticionesMatrix++;

    // 3. Llamar a la Matrix API — sources=0 (el clic), destinations=resto
    const destinosIdx = candidatas.map((_, i) => i + 1).join(';');
    const url = `https://api.mapbox.com/directions-matrix/v1/mapbox/driving/${coordsStr}` +
                `?sources=0&destinations=${destinosIdx}&annotations=duration&access_token=${mapboxgl.accessToken}`;

    try {
        const res  = await fetch(url);
        const data = await res.json();

        if (!data.durations || !data.durations[0]) {
            if (elEstado) {
                elEstado.textContent = 'No se pudo obtener los tiempos de conducción.';
                elEstado.classList.remove('waiting-click');
            }
            return;
        }

        // 4. Combinar resultados: agregar duración real a cada candidata, ordenar por tiempo
        const resultados = candidatas
            .map((u, i) => ({ ...u, duracionSeg: data.durations[0][i] }))
            .filter(u => u.duracionSeg !== null)
            .sort((a, b) => a.duracionSeg - b.duracionSeg);

        mostrarResultadosCercanas(resultados, clickCoords);

    } catch (err) {
        console.error('Error en Matrix API:', err);
        if (elEstado) {
            elEstado.textContent = 'Error al consultar la Matrix API.';
            elEstado.classList.remove('waiting-click');
        }
    }
}

function formatearTiempo(seg) {
    const min = Math.round(seg / 60);
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

function mostrarResultadosCercanas(resultados, origenCoords) {
    const elEstado = document.getElementById('cercanas-estado');
    const elLista  = document.getElementById('cercanas-lista');

    // 1. Desactivar modo de escucha — los clics en pines vuelven al popup normal
    modoUnidadesCercanas = false;
    document.getElementById('btn-cercanas').classList.remove('activo');

    // 2. Actualizar mensaje de estado
    elEstado.textContent = `${resultados.length} unidades encontradas. Presiona el botón para un nuevo cálculo.`;
    elEstado.classList.remove('waiting-click');

    // 3. Marcador de origen en el punto libre del clic
    limpiarResaltadoOrigen();
    const elOrigen = document.createElement('div');
    elOrigen.className = 'marcador-origen-cercanas';
    marcadorOrigenCercanas = new mapboxgl.Marker(elOrigen, { anchor: 'center' })
        .setLngLat(origenCoords)
        .addTo(map);

    // 4. Etiquetas de tiempo sobre los pines destino (capa dedicada)
    if (map.getSource('puntos-cercanos-source')) {
        const puntosConTiempo = resultados.map(u => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: u.coords },
            properties: { clues: u.clues, tiempoFormateado: formatearTiempo(u.duracionSeg) }
        }));
        map.getSource('puntos-cercanos-source').setData({ type: 'FeatureCollection', features: puntosConTiempo });
        if (map.getLayer('tiempo-viaje-labels')) {
            map.setLayoutProperty('tiempo-viaje-labels', 'visibility', 'visible');
        }
    }

    // 5. Dibujar líneas de conexión origen → destinos
    if (map.getSource('lineas-cercanas-source') && origenCoords) {
        limpiarLineasCercanas();
        const lineas = resultados.map((u, i) => ({
            type: 'Feature',
            id: i,
            geometry: { type: 'LineString', coordinates: [origenCoords, u.coords] },
            properties: {
                origenNombre:  'Punto de origen',
                origenClues:   '',
                destinoNombre: u.nombre,
                destinoClues:  u.clues,
                destinoEstado: u.estado,
                tiempo:        formatearTiempo(u.duracionSeg)
            }
        }));
        map.getSource('lineas-cercanas-source').setData({ type: 'FeatureCollection', features: lineas });
    }

    // 6. Renderizar lista ordenada en el panel con badge de tipo
    const popupLista = new mapboxgl.Popup({ closeButton: true, closeOnClick: true, offset: 8 });
    elLista.innerHTML = '';
    resultados.forEach(u => {
        const item = document.createElement('div');
        item.className = 'cercanas-item';
        const badgeClass = u.tipo === 'hospital' ? 'cercanas-badge-h' : 'cercanas-badge-pn';
        const badgeLabel = u.tipo === 'hospital' ? 'H' : 'PN';
        item.innerHTML = `<span class="cercanas-badge ${badgeClass}">${badgeLabel}</span>
                          <span class="cercanas-item-nombre" title="${u.nombre}">${u.nombre}</span>
                          <span class="cercanas-item-tiempo">${formatearTiempo(u.duracionSeg)}</span>`;

        item.addEventListener('click', () => {
            let html;
            if (u.tipo === 'hospital') {
                let stockHtml = '';
                if (u.stockActual !== undefined && u.stockActual !== null) {
                    const coberturaTexto = u.cobertura < 0 ? 'Sin demanda' : `${u.cobertura} meses`;
                    stockHtml = `<div style="border-top:1px solid #e2e8f0;margin-top:8px;padding-top:8px;">
                        <div style="font-size:0.8rem;color:#718096;margin-bottom:2px;">${u.medNombre || ''}</div>
                        <div style="font-size:0.9rem;color:#2d3748;margin-bottom:2px;">Existencias: <strong>${u.stockActual}</strong></div>
                        <div style="font-size:0.9rem;color:#2d3748;">Cobertura: <strong>${coberturaTexto}</strong></div>
                    </div>`;
                }
                html = `<div style="font-family:'Segoe UI',sans-serif;padding:10px 12px;min-width:220px;">
                    <div style="font-size:1rem;font-weight:bold;color:#1a202c;margin-bottom:4px;line-height:1.3;">${u.nombre}</div>
                    <div style="font-size:0.8rem;color:#718096;margin-bottom:2px;">CLUES: ${u.clues}</div>
                    <div style="font-size:0.8rem;color:#718096;">Estado: ${u.estado}</div>
                    ${stockHtml}
                </div>`;
            } else {
                html = `<div style="font-family:'Segoe UI',sans-serif;padding:10px 12px;min-width:220px;">
                    <div style="font-size:1rem;font-weight:bold;color:#1a202c;margin-bottom:6px;line-height:1.3;">${u.nombre}</div>
                    <div style="font-size:0.85rem;color:#718096;">CLUES: ${u.clues}</div>
                    <div style="font-size:0.85rem;color:#718096;">Tipología: ${u.tipologia || '—'}</div>
                    <div style="font-size:0.85rem;color:#718096;">Estatus: ${u.estatus || '—'}</div>
                </div>`;
            }
            popupLista.setLngLat(u.coords).setHTML(html).addTo(map);
        });

        elLista.appendChild(item);
    });
}

// ─── TOUR DE BIENVENIDA (implementación propia, sin librerías) ─────────────────

function iniciarTour() {
    const STEPS = [
        {
            icon: '🗺️',
            title: 'Sistema de Abasto',
            body: '(LOS DATOS CONTENIDOS EN ESTE MAPA SON MERAMENTE DE EJEMPLO NO REPRESENTAN LA REALIDAD DE LA UNIDADES MÉDICAS)Este mapa te permite consultar las existencias de medicamentos en las unidades médicas. Te mostramos cómo usarlo en 4 pasos.',
            selector: null
        },
        {
            icon: '💊',
            title: '1. Buscar Medicamento',
            body: 'Escribe la <strong>clave CNIS</strong> o parte del nombre. Al seleccionarlo, el mapa colorea cada unidad según su cobertura de abasto.',
            selector: '.autocomplete-wrapper',
            images: ['docs/images/medicamento.png']
        },
        {
            icon: '📍',
            title: '2. Filtrar por Estado',
            body: 'Acota los resultados a una <strong>entidad federativa</strong>. El mapa hará zoom automático a la región seleccionada.',
            selector: '#selector-estado',
            images: ['docs/images/selector entidad.png']
        },
        {
            icon: '🔧',
            title: '3. Panel de Herramientas',
            body: 'Al presionar este botón se despliega el menú de herramientas: cambia el tema del mapa, calcula <strong>rutas</strong> entre unidades o genera <strong>isócronas</strong> para logística de traslados.',
            selector: '#btn-menu-derecho',
            images: ['docs/images/rutas.png', 'docs/images/isocrona.png']
        },
        {
            icon: '📊',
            title: '4. Panel de Resultados',
            body: 'Aquí verás el número de unidades encontradas, la leyenda de cobertura semafórica y los detalles de rutas o isócronas activas.',
            selector: '#panel-resultados'
        }
    ];

    const overlay    = document.getElementById('ob-overlay');
    const highlight  = document.getElementById('ob-highlight');
    const card       = document.getElementById('ob-card');
    const iconEl     = document.getElementById('ob-icon');
    const titleEl    = document.getElementById('ob-title');
    const bodyEl     = document.getElementById('ob-body');
    const imagesEl   = document.getElementById('ob-images');
    const progressEl = document.getElementById('ob-progress');
    const btnSkip    = document.getElementById('ob-skip');
    const btnNext    = document.getElementById('ob-next');

    let step = 0;

    let pasoAnterior = -1;

    function mostrarPaso(i) {
        // Ejecutar onHide del paso anterior
        if (pasoAnterior >= 0 && STEPS[pasoAnterior].onHide) {
            STEPS[pasoAnterior].onHide();
        }
        pasoAnterior = i;

        const s = STEPS[i];

        // Ejecutar onShow del paso actual antes de calcular el bounding rect
        if (s.onShow) s.onShow();

        iconEl.textContent     = s.icon;
        titleEl.textContent    = s.title;
        bodyEl.innerHTML       = s.body;
        progressEl.textContent = `${i + 1} / ${STEPS.length}`;
        btnNext.textContent    = (i === STEPS.length - 1) ? 'Entendido ✓' : 'Siguiente →';

        // Renderizar imágenes y ajustar ancho de tarjeta
        if (s.images && s.images.length) {
            imagesEl.innerHTML = s.images.map(src =>
                `<img src="${src}" alt="" class="ob-img">`
            ).join('');
            imagesEl.style.display = 'flex';
            card.style.width = s.images.length >= 2 ? '480px' : '360px';
        } else {
            imagesEl.innerHTML = '';
            imagesEl.style.display = 'none';
            card.style.width = '360px';
        }

        // Con imágenes: centrar la tarjeta y resaltar el elemento sin mover la card
        const tieneImagenes = s.images && s.images.length > 0;

        if (s.selector) {
            const el = document.querySelector(s.selector);
            if (el) {
                const r   = el.getBoundingClientRect();
                const pad = 10;
                overlay.style.background = 'transparent';
                highlight.style.display  = 'block';
                highlight.style.top      = (r.top    - pad) + 'px';
                highlight.style.left     = (r.left   - pad) + 'px';
                highlight.style.width    = (r.width  + pad * 2) + 'px';
                highlight.style.height   = (r.height + pad * 2) + 'px';
                if (tieneImagenes) {
                    card.style.top       = '50%';
                    card.style.left      = '50%';
                    card.style.transform = 'translate(-50%, -50%)';
                } else {
                    posicionarCard(r, pad);
                }
            }
        } else {
            overlay.style.background = 'rgba(0, 0, 0, 0.55)';
            highlight.style.display  = 'none';
            card.style.top       = '50%';
            card.style.left      = '50%';
            card.style.transform = 'translate(-50%, -50%)';
        }
    }

    function posicionarCard(r, pad) {
        const imgCount = s.images ? s.images.length : 0;
        const cardW  = imgCount >= 2 ? 480 : 360;
        const cardH  = imgCount > 0  ? 340 : 240;
        const margin = 16;
        const vw     = window.innerWidth;
        const vh     = window.innerHeight;
        card.style.transform = '';

        const clampTop  = (t) => Math.max(margin, Math.min(t, vh - cardH - margin));
        const clampLeft = (l) => Math.max(margin, Math.min(l, vw - cardW - margin));

        if (r.right + pad + margin + cardW <= vw) {
            // Derecha
            card.style.left = (r.right + pad + margin) + 'px';
            card.style.top  = clampTop(r.top - pad) + 'px';
        } else if (r.left - pad - margin - cardW >= 0) {
            // Izquierda
            card.style.left = (r.left - pad - margin - cardW) + 'px';
            card.style.top  = clampTop(r.top - pad) + 'px';
        } else if (r.top - pad - margin - cardH >= 0) {
            // Arriba
            card.style.top  = (r.top - pad - margin - cardH) + 'px';
            card.style.left = clampLeft(r.left - pad) + 'px';
        } else {
            // Abajo
            card.style.top  = (r.bottom + pad + margin) + 'px';
            card.style.left = clampLeft(r.left - pad) + 'px';
        }
    }

    function cerrar() {
        if (pasoAnterior >= 0 && STEPS[pasoAnterior].onHide) {
            STEPS[pasoAnterior].onHide();
        }
        overlay.style.opacity   = '0';
        highlight.style.opacity = '0';
        card.style.opacity      = '0';
        setTimeout(() => {
            overlay.style.display   = 'none';
            highlight.style.display = 'none';
            card.style.display      = 'none';
            overlay.style.opacity   = '1';
            highlight.style.opacity = '1';
            card.style.opacity      = '1';
        }, 300);
    }

    btnNext.addEventListener('click', () => {
        if (step < STEPS.length - 1) {
            step++;
            mostrarPaso(step);
        } else {
            cerrar();
        }
    });

    btnSkip.addEventListener('click', cerrar);

    // Mostrar tour
    overlay.style.display  = 'block';
    card.style.display     = 'block';
    mostrarPaso(0);
}

// ─── BUSCADOR GLOBAL (Alt+Espacio) ────────────────────────────────────────────

let spotlightAbierto   = false;
let spotlightDebounce  = null;
let spotlightIdxActivo = -1;
let spotlightResultados = [];
let spotlightPopup     = null;

function abrirSpotlight() {
    spotlightAbierto = true;
    document.getElementById('spotlight-overlay').classList.add('visible');
    document.getElementById('spotlight').classList.add('visible');
    const input = document.getElementById('spotlight-input');
    input.value = '';
    input.focus();
    spotlightIdxActivo = -1;
    spotlightResultados = [];
    document.getElementById('spotlight-resultados').innerHTML = '';
    lucide.createIcons();
}

function cerrarSpotlight() {
    spotlightAbierto = false;
    document.getElementById('spotlight-overlay').classList.remove('visible');
    document.getElementById('spotlight').classList.remove('visible');
    if (spotlightPopup) { spotlightPopup.remove(); spotlightPopup = null; }
}

function resaltarTermino(texto, termino) {
    if (!termino) return texto;
    const t = termino.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return texto.replace(new RegExp(`(${t})`, 'gi'), '<mark>$1</mark>');
}

function renderizarResultadosSpotlight(termino) {
    const contenedor = document.getElementById('spotlight-resultados');
    if (!spotlightResultados.length) {
        contenedor.innerHTML = `<div class="spotlight-vacio">Sin resultados para "<strong>${termino}</strong>"</div>`;
        return;
    }

    contenedor.innerHTML = spotlightResultados.map((r, i) => {
        const esHosp = r.tipo === 'hospital';
        const icono  = esHosp ? 'building-2' : 'map-pin';
        const tipoClass = esHosp ? 'spotlight-tipo-h' : 'spotlight-tipo-pn';
        const nombreHL = resaltarTermino(r.nombre, termino);
        return `<div class="spotlight-item${i === spotlightIdxActivo ? ' activo' : ''}" data-idx="${i}">
            <span class="spotlight-tipo ${tipoClass}"><i data-lucide="${icono}"></i></span>
            <span class="spotlight-info">
                <div class="spotlight-nombre">${nombreHL}</div>
                <div class="spotlight-meta">${r.clues} · ${r.entidad}</div>
            </span>
        </div>`;
    }).join('');

    lucide.createIcons();

    contenedor.querySelectorAll('.spotlight-item').forEach(el => {
        el.addEventListener('mouseenter', () => {
            spotlightIdxActivo = parseInt(el.dataset.idx);
            actualizarActivoSpotlight();
        });
        el.addEventListener('click', () => {
            seleccionarResultadoSpotlight(spotlightResultados[parseInt(el.dataset.idx)]);
        });
    });
}

function actualizarActivoSpotlight() {
    document.querySelectorAll('.spotlight-item').forEach((el, i) => {
        el.classList.toggle('activo', i === spotlightIdxActivo);
    });
}

function seleccionarResultadoSpotlight(resultado) {
    cerrarSpotlight();

    const [lon, lat] = resultado.coords;

    // Seleccionar el estado si no está ya seleccionado — sin tocar otros filtros
    const entidadNorm = normalizarEstado(resultado.entidad);
    const yaSeleccionado = estadosSeleccionados.some(e => normalizarEstado(e) === entidadNorm);

    if (!yaSeleccionado) {
        // Buscar el nombre exacto como aparece en estadosSeleccionados (mayúsculas)
        const featEdo = datosEstadosGeo
            ? datosEstadosGeo.features.find(f => normalizarEstado(f.properties.NOMGEO) === entidadNorm)
            : null;
        const nombreEdo = featEdo ? resultado.entidad : resultado.entidad;
        estadosSeleccionados.push(nombreEdo);
        aplicarFiltros();
        actualizarUIEstados();
    }

    // Si es primer nivel, activar la capa
    if (resultado.tipo === 'primer_nivel' && !capaPrimerNivelActiva) {
        capaPrimerNivelActiva = true;
        actualizarCapaPrimerNivel();
        actualizarTogglePrimerNivel();
    }

    // Volar al punto
    map.flyTo({ center: [lon, lat], zoom: 12, duration: 1200, essential: true });

    // Popup con info del índice (Opción A)
    const esHosp = resultado.tipo === 'hospital';
    const colorTipo  = esHosp ? '#3b82f6' : '#10b981';
    const labelTipo  = esHosp ? 'Hospital' : 'Primer nivel';
    const html = `<div style="font-family:'Segoe UI',sans-serif;padding:10px 12px;min-width:210px;">
        <div style="font-size:0.72rem;font-weight:700;color:${colorTipo};text-transform:uppercase;letter-spacing:.05em;margin-bottom:5px;">${labelTipo}</div>
        <div style="font-size:0.97rem;font-weight:700;color:#1a202c;line-height:1.3;margin-bottom:6px;">${resultado.nombre}</div>
        <div style="font-size:0.82rem;color:#718096;">CLUES: ${resultado.clues}</div>
        <div style="font-size:0.82rem;color:#718096;">Estado: ${resultado.entidad}</div>
    </div>`;

    if (spotlightPopup) spotlightPopup.remove();
    spotlightPopup = new mapboxgl.Popup({ closeButton: true, closeOnClick: true, offset: [0, -10] })
        .setLngLat([lon, lat])
        .setHTML(html)
        .addTo(map);
}

// ── Event listeners del buscador ──────────────────────────────────────────────

// Atajo de teclado Alt+Espacio
document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.code === 'KeyB') {
        e.preventDefault();
        spotlightAbierto ? cerrarSpotlight() : abrirSpotlight();
        return;
    }
    if (!spotlightAbierto) return;

    if (e.key === 'Escape') { cerrarSpotlight(); return; }

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        spotlightIdxActivo = Math.min(spotlightIdxActivo + 1, spotlightResultados.length - 1);
        actualizarActivoSpotlight();
        return;
    }
    if (e.key === 'ArrowUp') {
        e.preventDefault();
        spotlightIdxActivo = Math.max(spotlightIdxActivo - 1, 0);
        actualizarActivoSpotlight();
        return;
    }
    if (e.key === 'Enter' && spotlightIdxActivo >= 0 && spotlightResultados[spotlightIdxActivo]) {
        seleccionarResultadoSpotlight(spotlightResultados[spotlightIdxActivo]);
    }
});

// Input con debounce
document.getElementById('spotlight-input').addEventListener('input', (e) => {
    clearTimeout(spotlightDebounce);
    const termino = e.target.value.trim();
    if (!termino) {
        document.getElementById('spotlight-resultados').innerHTML = '';
        spotlightResultados = [];
        return;
    }
    spotlightDebounce = setTimeout(() => {
        spotlightResultados = buscarUnidades(termino, 10);
        spotlightIdxActivo  = spotlightResultados.length ? 0 : -1;
        renderizarResultadosSpotlight(termino);
    }, 300);
});

// Cerrar al hacer clic en el overlay
document.getElementById('spotlight-overlay').addEventListener('click', cerrarSpotlight);

// ─── BUSCADOR ESTÁTICO (esquina superior izquierda) ───────────────────────────

let estatDebounce   = null;
let estatResultados = [];
let estatIdxActivo  = -1;

function renderizarResultadosEstatico(termino) {
    const contenedor = document.getElementById('buscador-estatico-resultados');
    if (!estatResultados.length) {
        contenedor.innerHTML = `<div class="spotlight-vacio">Sin resultados para "<strong>${termino}</strong>"</div>`;
        contenedor.classList.add('visible');
        return;
    }
    contenedor.innerHTML = estatResultados.map((r, i) => {
        const esHosp    = r.tipo === 'hospital';
        const icono     = esHosp ? 'building-2' : 'map-pin';
        const tipoClass = esHosp ? 'spotlight-tipo-h' : 'spotlight-tipo-pn';
        const nombreHL  = resaltarTermino(r.nombre, termino);
        return `<div class="spotlight-item${i === estatIdxActivo ? ' activo' : ''}" data-idx="${i}">
            <span class="spotlight-tipo ${tipoClass}"><i data-lucide="${icono}"></i></span>
            <span class="spotlight-info">
                <div class="spotlight-nombre">${nombreHL}</div>
                <div class="spotlight-meta">${r.clues} · ${r.entidad}</div>
            </span>
        </div>`;
    }).join('');
    lucide.createIcons();
    contenedor.classList.add('visible');

    contenedor.querySelectorAll('.spotlight-item').forEach(el => {
        el.addEventListener('mouseenter', () => {
            estatIdxActivo = parseInt(el.dataset.idx);
            contenedor.querySelectorAll('.spotlight-item').forEach((e, i) =>
                e.classList.toggle('activo', i === estatIdxActivo));
        });
        el.addEventListener('click', () => {
            seleccionarResultadoSpotlight(estatResultados[parseInt(el.dataset.idx)]);
            cerrarBuscadorEstatico();
            document.getElementById('buscador-estatico-input').value = '';
        });
    });
}

function cerrarBuscadorEstatico() {
    const contenedor = document.getElementById('buscador-estatico-resultados');
    contenedor.classList.remove('visible');
    contenedor.innerHTML = '';
    estatResultados = [];
    estatIdxActivo  = -1;
}

const inputEstatico = document.getElementById('buscador-estatico-input');

inputEstatico.addEventListener('input', (e) => {
    clearTimeout(estatDebounce);
    const termino = e.target.value.trim();
    if (!termino) { cerrarBuscadorEstatico(); return; }
    estatDebounce = setTimeout(() => {
        estatResultados = buscarUnidades(termino, 8);
        estatIdxActivo  = estatResultados.length ? 0 : -1;
        renderizarResultadosEstatico(termino);
    }, 300);
});

inputEstatico.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { cerrarBuscadorEstatico(); inputEstatico.blur(); return; }
    if (e.key === 'ArrowDown') {
        e.preventDefault();
        estatIdxActivo = Math.min(estatIdxActivo + 1, estatResultados.length - 1);
        document.querySelectorAll('#buscador-estatico-resultados .spotlight-item')
            .forEach((el, i) => el.classList.toggle('activo', i === estatIdxActivo));
        return;
    }
    if (e.key === 'ArrowUp') {
        e.preventDefault();
        estatIdxActivo = Math.max(estatIdxActivo - 1, 0);
        document.querySelectorAll('#buscador-estatico-resultados .spotlight-item')
            .forEach((el, i) => el.classList.toggle('activo', i === estatIdxActivo));
        return;
    }
    if (e.key === 'Enter' && estatIdxActivo >= 0 && estatResultados[estatIdxActivo]) {
        seleccionarResultadoSpotlight(estatResultados[estatIdxActivo]);
        cerrarBuscadorEstatico();
        inputEstatico.value = '';
    }
});

// Cerrar al hacer clic fuera del buscador estático
document.addEventListener('click', (e) => {
    if (!document.getElementById('buscador-estatico').contains(e.target)) {
        cerrarBuscadorEstatico();
    }
});
