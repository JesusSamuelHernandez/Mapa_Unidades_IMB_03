// ─── MOTOR DE BÚSQUEDA DE UNIDADES ───────────────────────────────────────────
// Archivo independiente. No modifica el DOM ni hace fetch.
// Depende de que script.js haya llamado prepararIndiceBusqueda(rawIndice)
// después de cargar data/indice_busqueda.json.

let dataBusquedaTotal = [];   // índice plano, una entrada por unidad

/**
 * Puebla dataBusquedaTotal con el array crudo del JSON del índice.
 * Se llama una sola vez al cargar el mapa.
 * @param {Array} rawIndice  - contenido de indice_busqueda.json ya parseado
 */
function prepararIndiceBusqueda(rawIndice) {
    if (!Array.isArray(rawIndice)) {
        console.warn('prepararIndiceBusqueda: se esperaba un array');
        return;
    }
    dataBusquedaTotal = rawIndice;
    console.log(`Índice de búsqueda listo: ${dataBusquedaTotal.length} unidades`);
}

/**
 * Normaliza un texto: quita acentos y convierte a minúsculas.
 * @param {string} str
 * @returns {string}
 */
function normalizarTexto(str) {
    if (!str) return '';
    return str.normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .toLowerCase()
              .trim();
}

/**
 * Busca unidades en el índice por nombre o CLUES.
 * Devuelve resultados ordenados: primero los que empiezan con el término,
 * luego los que lo contienen en cualquier posición.
 *
 * @param {string} termino       - texto ingresado por el usuario
 * @param {number} maxResultados - límite de resultados (default 10)
 * @returns {Array}              - entradas del índice que coinciden
 */
function buscarUnidades(termino, maxResultados = 10) {
    if (!termino || !termino.trim()) return [];

    const t = normalizarTexto(termino);

    const empiezan  = [];
    const contienen = [];

    for (const entrada of dataBusquedaTotal) {
        const enNombre = entrada.nombreNormalizado.includes(t);
        const enClues  = entrada.clues.toLowerCase().startsWith(t);

        if (!enNombre && !enClues) continue;

        if (entrada.nombreNormalizado.startsWith(t) || enClues) {
            empiezan.push(entrada);
        } else {
            contienen.push(entrada);
        }

        if (empiezan.length + contienen.length >= maxResultados * 2) break;
    }

    return [...empiezan, ...contienen].slice(0, maxResultados);
}
