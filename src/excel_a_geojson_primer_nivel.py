"""
excel_a_geojson_primer_nivel.py
--------------------------------
Convierte Primer_nivel.xlsx en un archivo GeoJSON por estado,
siguiendo la misma convención de nombres que los AGEB:
    data/primer_nivel/CVE_ENT_02.geojson
    data/primer_nivel/CVE_ENT_07.geojson
    ...

Uso:
    python excel_a_geojson_primer_nivel.py

Requisito:
    pip install openpyxl
"""

import json
import os
import openpyxl

# ── Rutas ─────────────────────────────────────────────────────────────────────
BASE_DIR    = os.path.dirname(os.path.abspath(__file__))
EXCEL_PATH  = os.path.join(BASE_DIR, '..', 'data', 'primer_nivel', 'Primer_nivel.xlsx')
OUTPUT_DIR  = os.path.join(BASE_DIR, '..', 'data', 'primer_nivel')

# ── Índices de columnas (0-based) ─────────────────────────────────────────────
# CLUES | CLAVE DE LA ENTIDAD | ENTIDAD | NOMBRE DE TIPOLOGIA | NOMBRE DE LA UNIDAD
# CLAVE ESTATUS DE OPERACION | ESTATUS DE OPERACION | CLAVE NIVEL ATENCION
# LATITUD | LONGITUD | CLUES_HO_destino
COL_CLUES           = 0
COL_CVE_ENT         = 1
COL_ENTIDAD         = 2
COL_TIPOLOGIA       = 3
COL_NOMBRE          = 4
COL_CVE_ESTATUS     = 5
COL_ESTATUS         = 6
COL_CVE_NIVEL       = 7
COL_LAT             = 8
COL_LON             = 9
COL_CLUES_HO        = 10


def limpiar(valor):
    """Devuelve None si el valor está vacío, str limpio si no."""
    if valor is None:
        return None
    s = str(valor).strip()
    return s if s else None


def main():
    print(f"Leyendo: {EXCEL_PATH}")
    wb = openpyxl.load_workbook(EXCEL_PATH, read_only=True, data_only=True)
    ws = wb.active

    # Agrupar filas por clave de entidad
    por_entidad = {}   # '02' -> [feature, feature, ...]
    omitidas    = 0
    procesadas  = 0

    for idx, row in enumerate(ws.iter_rows(min_row=2, values_only=True), start=2):
        clues       = limpiar(row[COL_CLUES])
        cve_ent     = limpiar(row[COL_CVE_ENT])
        entidad     = limpiar(row[COL_ENTIDAD])
        tipologia   = limpiar(row[COL_TIPOLOGIA])
        nombre      = limpiar(row[COL_NOMBRE])
        cve_estatus = limpiar(row[COL_CVE_ESTATUS])
        estatus     = limpiar(row[COL_ESTATUS])
        cve_nivel   = limpiar(row[COL_CVE_NIVEL])
        lat_raw     = limpiar(row[COL_LAT])
        lon_raw     = limpiar(row[COL_LON])
        clues_ho    = limpiar(row[COL_CLUES_HO])

        # Validar coordenadas
        try:
            lat = float(lat_raw)
            lon = float(lon_raw)
        except (TypeError, ValueError):
            print(f"  [OMITIDA] Fila {idx}: coordenadas inválidas ({lat_raw}, {lon_raw}) — CLUES={clues}")
            omitidas += 1
            continue

        # Validar clave de entidad
        if not cve_ent:
            print(f"  [OMITIDA] Fila {idx}: sin clave de entidad — CLUES={clues}")
            omitidas += 1
            continue

        # Normalizar clave a 2 dígitos
        cve_ent = str(cve_ent).zfill(2)

        feature = {
            "type": "Feature",
            "geometry": {
                "type": "Point",
                "coordinates": [lon, lat]
            },
            "properties": {
                "clues":        clues,
                "cve_ent":      cve_ent,
                "entidad":      entidad,
                "tipologia":    tipologia,
                "nombre":       nombre,
                "cve_estatus":  cve_estatus,
                "estatus":      estatus,
                "cve_nivel":    cve_nivel,
                "clues_ho":     clues_ho
            }
        }

        por_entidad.setdefault(cve_ent, []).append(feature)
        procesadas += 1

    wb.close()

    # Escribir un GeoJSON por entidad
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    archivos_creados = 0

    for cve_ent, features in sorted(por_entidad.items()):
        nombre_archivo = f"CVE_ENT_{cve_ent}.geojson"
        ruta_salida    = os.path.join(OUTPUT_DIR, nombre_archivo)

        geojson = {
            "type": "FeatureCollection",
            "cve_ent": cve_ent,
            "features": features
        }

        with open(ruta_salida, 'w', encoding='utf-8') as f:
            json.dump(geojson, f, ensure_ascii=False, separators=(',', ':'))

        print(f"  OK {nombre_archivo}  ({len(features)} unidades)")
        archivos_creados += 1

    print()
    print(f"Procesadas : {procesadas}")
    print(f"Omitidas   : {omitidas}")
    print(f"Archivos   : {archivos_creados}")
    print(f"Destino    : {os.path.abspath(OUTPUT_DIR)}")


if __name__ == '__main__':
    main()
