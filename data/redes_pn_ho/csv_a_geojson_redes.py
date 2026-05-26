"""
csv_a_geojson_redes.py
----------------------
Convierte RISS_PNA_SNA.csv en archivos GeoJSON de líneas (una por estado),
separados por Entidad_DSTN (CVE_ENT del destino).

Salida: red_ref_XX.geojson  en la misma carpeta (XX = CVE_ENT de 2 dígitos)
Cada feature es un LineString de origen → destino con propiedades:
  clues_orgn, clues_dstn, total_minu, shape_leng
"""

import csv
import json
import os
from collections import defaultdict

SCRIPT_DIR  = os.path.dirname(os.path.abspath(__file__))
CSV_PATH    = os.path.join(SCRIPT_DIR, 'RISS_PNA_SNA.csv')
OUTPUT_DIR  = SCRIPT_DIR   # misma carpeta

# Agrupar features por entidad
grupos = defaultdict(list)

with open(CSV_PATH, encoding='utf-8') as f:
    reader = csv.DictReader(f)
    for i, row in enumerate(reader, 1):
        cve = row['Entidad_DSTN'].strip().zfill(2)

        # Ignorar registros sin entidad válida
        if cve == '00':
            continue

        try:
            lon_o = float(row['lon_ORGN'])
            lat_o = float(row['lat_ORGN'])
            lon_d = float(row['lon_DSTN'])
            lat_d = float(row['lat_DSTN'])
        except (ValueError, KeyError):
            print(f"  Fila {i}: coordenadas inválidas, se omite.")
            continue

        feature = {
            "type": "Feature",
            "geometry": {
                "type": "LineString",
                "coordinates": [
                    [lon_o, lat_o],
                    [lon_d, lat_d]
                ]
            },
            "properties": {
                "clues_orgn":  row['CLUES_ORGN'].strip(),
                "clues_dstn":  row['CLUES_DSTN'].strip(),
                "total_minu":  float(row['Total_Minu'])  if row['Total_Minu']  else None,
                "shape_leng":  float(row['Shape_Leng'])  if row['Shape_Leng']  else None,
            }
        }
        grupos[cve].append(feature)

# Escribir un GeoJSON por entidad
for cve, features in sorted(grupos.items()):
    geojson = {
        "type": "FeatureCollection",
        "features": features
    }
    out_path = os.path.join(OUTPUT_DIR, f'red_ref_{cve}.geojson')
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(geojson, f, ensure_ascii=False)
    print(f"OK  CVE_ENT {cve}: {len(features)} lineas -> {os.path.basename(out_path)}")

print(f"\nListo. {len(grupos)} archivos generados en:\n  {OUTPUT_DIR}")
