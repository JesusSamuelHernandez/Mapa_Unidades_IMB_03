"""
generar_indice_busqueda.py
--------------------------
Genera data/indice_busqueda.json con una entrada por unidad médica
(hospitales + primer nivel), conteniendo solo los campos necesarios
para el motor de búsqueda del mapa.

Uso:
    python generar_indice_busqueda.py

No requiere dependencias externas (solo stdlib).
"""

import json
import os
import unicodedata

# ── Rutas ─────────────────────────────────────────────────────────────────────
BASE_DIR         = os.path.dirname(os.path.abspath(__file__))
DATA_DIR         = os.path.join(BASE_DIR, '..', 'data')
HOSPITALES_PATH  = os.path.join(DATA_DIR, 'hospitales.json')
PRIMER_NIVEL_DIR = os.path.join(DATA_DIR, 'primer_nivel')
OUTPUT_PATH      = os.path.join(DATA_DIR, 'indice_busqueda.json')


def normalizar(texto):
    """Quita acentos y convierte a minúsculas."""
    if not texto:
        return ''
    nfkd = unicodedata.normalize('NFD', str(texto))
    sin_acentos = ''.join(c for c in nfkd if unicodedata.category(c) != 'Mn')
    return sin_acentos.lower().strip()


def main():
    indice = []

    # ── 1. Hospitales ─────────────────────────────────────────────────────────
    print(f"Leyendo hospitales: {HOSPITALES_PATH}")
    with open(HOSPITALES_PATH, encoding='utf-8') as f:
        hospitales = json.load(f)

    for clues, h in hospitales.items():
        nombre = h.get('hospital') or h.get('nombre') or ''
        lat    = h.get('lat')
        lon    = h.get('lon')
        if lat is None or lon is None:
            continue
        indice.append({
            'clues':             clues,
            'nombre':            nombre,
            'nombreNormalizado': normalizar(nombre),
            'tipo':              'hospital',
            'entidad':           h.get('estado', ''),
            'cve_ent':           None,
            'coords':            [float(lon), float(lat)]
        })

    print(f"  Hospitales indexados: {len(indice)}")

    # ── 2. Primer nivel ───────────────────────────────────────────────────────
    geojsons = sorted(
        f for f in os.listdir(PRIMER_NIVEL_DIR)
        if f.startswith('CVE_ENT_') and f.endswith('.geojson')
    )
    print(f"Leyendo {len(geojsons)} archivos de primer nivel...")

    conteo_pn = 0
    for archivo in geojsons:
        ruta = os.path.join(PRIMER_NIVEL_DIR, archivo)
        with open(ruta, encoding='utf-8') as f:
            data = json.load(f)

        for feat in data.get('features', []):
            p      = feat.get('properties', {})
            coords = feat.get('geometry', {}).get('coordinates')
            if not coords:
                continue
            nombre = p.get('nombre', '')
            indice.append({
                'clues':             p.get('clues', ''),
                'nombre':            nombre,
                'nombreNormalizado': normalizar(nombre),
                'tipo':              'primer_nivel',
                'entidad':           p.get('entidad', ''),
                'cve_ent':           p.get('cve_ent'),
                'coords':            [float(coords[0]), float(coords[1])]
            })
            conteo_pn += 1

    print(f"  Primer nivel indexado: {conteo_pn}")

    # ── 3. Escribir índice ────────────────────────────────────────────────────
    with open(OUTPUT_PATH, 'w', encoding='utf-8') as f:
        json.dump(indice, f, ensure_ascii=False, separators=(',', ':'))

    size_kb = os.path.getsize(OUTPUT_PATH) / 1024
    print()
    print(f"Total entradas : {len(indice)}")
    print(f"Tamanio        : {size_kb:.0f} KB")
    print(f"Destino        : {os.path.abspath(OUTPUT_PATH)}")


if __name__ == '__main__':
    main()
