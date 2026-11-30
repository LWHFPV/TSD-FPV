#!/usr/bin/env python3
"""Probe the public Meta/WRI CHMv2 COG for the fixed forest-planner validation AOI.

This is a source-availability and metadata probe only. It does not certify canopy
height accuracy, obstacle clearance, battery feasibility, or flight readiness.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
from pathlib import Path

import boto3
import numpy as np
import rasterio
from botocore import UNSIGNED
from botocore.config import Config
from botocore.exceptions import ClientError
from pyproj import Transformer
from rasterio.windows import Window, from_bounds

BUCKET = "dataforgood-fb-data"
PREFIX = "forests/v2/global/dinov3_global_chm_v2_ml3/"
HOME = {"lat": 37.71163, "lng": 127.07878}
CORNERS = [
    {"lat": 37.71170, "lng": 127.07885},
    {"lat": 37.71170, "lng": 127.07945},
    {"lat": 37.71215, "lng": 127.07938},
    {"lat": 37.71215, "lng": 127.07882},
]


def quadkey(lng: float, lat: float, zoom: int = 10) -> str:
    lat = max(min(lat, 85.05112878), -85.05112878)
    n = 1 << zoom
    xt = (lng + 180.0) / 360.0 * n
    yt = (1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0 * n
    x, y = int(math.floor(xt)), int(math.floor(yt))
    digits = []
    for level in range(zoom, 0, -1):
        mask = 1 << (level - 1)
        digit = (1 if x & mask else 0) + (2 if y & mask else 0)
        digits.append(str(digit))
    return "".join(digits)


def point_in_polygon(x: float, y: float, polygon: list[tuple[float, float]]) -> bool:
    inside = False
    j = len(polygon) - 1
    for i, (xi, yi) in enumerate(polygon):
        xj, yj = polygon[j]
        crosses = ((yi > y) != (yj > y)) and (
            x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-30) + xi
        )
        if crosses:
            inside = not inside
        j = i
    return inside


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", default="forest-canopy-evidence")
    args = parser.parse_args()
    out = Path(args.output)
    out.mkdir(parents=True, exist_ok=True)

    tile_ids = sorted({quadkey(p["lng"], p["lat"]) for p in [HOME, *CORNERS]})
    if len(tile_ids) != 1:
        raise SystemExit("AOI_CROSSES_CHMV2_TILE_BOUNDARY:" + ",".join(tile_ids))
    tile = tile_ids[0]
    chm_key = PREFIX + "chm/" + tile + ".tif"
    metadata_prefix = PREFIX + "metadata/"
    s3 = boto3.client("s3", region_name="us-east-1", config=Config(signature_version=UNSIGNED))

    try:
        chm_head = s3.head_object(Bucket=BUCKET, Key=chm_key)
    except ClientError as exc:
        raise SystemExit("CHMV2_TARGET_TILE_NOT_FOUND:" + chm_key) from exc

    try:
        index_head = s3.head_object(Bucket=BUCKET, Key=PREFIX + "tiles.geojson")
        index_status = "present"
        index_size = index_head.get("ContentLength")
    except ClientError:
        index_status, index_size = "not_resolved", None

    metadata_probe = s3.list_objects_v2(
        Bucket=BUCKET, Prefix=metadata_prefix + tile, MaxKeys=50
    )
    metadata_keys = [x["Key"] for x in metadata_probe.get("Contents", [])]
    if not metadata_keys:
        metadata_preview = s3.list_objects_v2(
            Bucket=BUCKET, Prefix=metadata_prefix, MaxKeys=30
        )
        metadata_keys = [x["Key"] for x in metadata_preview.get("Contents", [])]
    matching_metadata = [k for k in metadata_keys if tile in k]
    observation_date_properties = []
    metadata_status = "not_resolved"
    metadata_key = matching_metadata[0] if matching_metadata else None
    if metadata_key:
        try:
            obj = s3.get_object(Bucket=BUCKET, Key=metadata_key)
            metadata_doc = json.loads(obj["Body"].read())
            features = metadata_doc.get("features", [])
            for feature in features:
                props = feature.get("properties", {})
                date_fields = {
                    k: v for k, v in props.items()
                    if "date" in k.lower() or "time" in k.lower()
                }
                if date_fields:
                    observation_date_properties.append(date_fields)
            metadata_status = "matching_geojson_found"
        except Exception as exc:  # preserve the probe result; do not infer dates
            metadata_status = "matching_geojson_unreadable:" + type(exc).__name__

    url = f"https://{BUCKET}.s3.us-east-1.amazonaws.com/{chm_key}"
    corners_xy_transform = Transformer.from_crs("EPSG:4326", "EPSG:3857", always_xy=True)
    inverse_transform = Transformer.from_crs("EPSG:3857", "EPSG:4326", always_xy=True)
    polygon_xy = [corners_xy_transform.transform(p["lng"], p["lat"]) for p in CORNERS]
    home_xy = corners_xy_transform.transform(HOME["lng"], HOME["lat"])
    xs = [p[0] for p in polygon_xy]
    ys = [p[1] for p in polygon_xy]
    left, right = min(xs), max(xs)
    bottom, top = min(ys), max(ys)

    with rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
        CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
        GDAL_HTTP_MAX_RETRY="2",
        GDAL_HTTP_RETRY_DELAY="1",
    ):
        with rasterio.open("/vsicurl/" + url) as src:
            if src.crs is None or src.crs.to_epsg() != 3857:
                raise SystemExit("CHMV2_TARGET_CRS_NOT_EPSG3857")
            if src.count != 1 or src.dtypes[0] != "uint8":
                raise SystemExit("CHMV2_TARGET_RASTER_SCHEMA_MISMATCH")
            if not (src.bounds.left <= left and src.bounds.right >= right
                    and src.bounds.bottom <= bottom and src.bounds.top >= top):
                raise SystemExit("CHMV2_TARGET_TILE_DOES_NOT_COVER_AOI")

            window = from_bounds(left, bottom, right, top, transform=src.transform)
            window = window.round_offsets().round_lengths()
            window = window.intersection(Window(0, 0, src.width, src.height))
            data = src.read(1, window=window, masked=True)
            masks = src.read_masks(1, window=window)
            masked = np.ma.getmaskarray(data)
            scale = float(src.scales[0] if src.scales else 1.0)
            offset = float(src.offsets[0] if src.offsets else 0.0)
            values = np.asarray(data.data, dtype=float) * scale + offset
            valid = (~masked) & (masks > 0) & np.isfinite(values)
            valid_values = values[valid]
            if valid_values.size == 0:
                raise SystemExit("CHMV2_AOI_HAS_NO_VALID_PIXELS")

            # 5 m sample grid, clipped to the quadrilateral.
            samples = []
            step_m = 5.0
            nx = max(2, int(math.ceil((right - left) / step_m)) + 1)
            ny = max(2, int(math.ceil((top - bottom) / step_m)) + 1)
            win_row, win_col = int(window.row_off), int(window.col_off)
            for iy in range(ny):
                y = bottom + (top - bottom) * iy / (ny - 1)
                for ix in range(nx):
                    x = left + (right - left) * ix / (nx - 1)
                    if not point_in_polygon(x, y, polygon_xy):
                        continue
                    row, col = src.index(x, y)
                    rr, cc = row - win_row, col - win_col
                    if not (0 <= rr < values.shape[0] and 0 <= cc < values.shape[1]):
                        continue
                    if not valid[rr, cc]:
                        continue
                    lng, lat = inverse_transform.transform(x, y)
                    samples.append({
                        "latitude": round(lat, 8),
                        "longitude": round(lng, 8),
                        "canopy_height_m": round(float(values[rr, cc]), 3),
                        "valid_mask": True,
                        "tile_quadkey": tile,
                    })

            sample_path = out / "chmv2-canopy-samples.csv"
            with sample_path.open("w", newline="", encoding="utf-8") as fp:
                writer = csv.DictWriter(
                    fp, fieldnames=["latitude", "longitude", "canopy_height_m", "valid_mask", "tile_quadkey"]
                )
                writer.writeheader()
                writer.writerows(samples)

            report = {
                "schema": "tsd.forest.chmv2-target-tile-probe.v1",
                "status": "raster_read_passed_observation_date_pending" if metadata_status != "matching_geojson_found"
                          else "raster_and_metadata_geojson_found_date_fields_require_review",
                "source": {
                    "bucket": BUCKET,
                    "prefix": PREFIX,
                    "license": "CC BY 4.0",
                    "tileIndexStatus": index_status,
                    "tileIndexBytes": index_size,
                    "chmKey": chm_key,
                    "chmBytes": chm_head.get("ContentLength"),
                    "metadataPrefix": metadata_prefix,
                    "metadataStatus": metadata_status,
                    "metadataKey": metadata_key,
                    "observationDateProperties": observation_date_properties,
                },
                "tile": {
                    "quadkey": tile,
                    "zoom": 10,
                    "crs": src.crs.to_string(),
                    "width": src.width,
                    "height": src.height,
                    "bands": src.count,
                    "dtype": src.dtypes[0],
                    "nodata": src.nodata,
                    "transform": list(src.transform)[:6],
                    "pixelSizeProjectedM": [abs(float(src.transform.a)), abs(float(src.transform.e))],
                    "scales": list(src.scales),
                    "offsets": list(src.offsets),
                    "maskFlags": [str(x) for x in src.mask_flag_enums[0]],
                    "window": {
                        "rowOff": int(window.row_off), "colOff": int(window.col_off),
                        "height": int(window.height), "width": int(window.width)
                    },
                },
                "aoi": {
                    "homeWebMercator": [round(home_xy[0], 3), round(home_xy[1], 3)],
                    "boundsWebMercator": [round(left, 3), round(bottom, 3), round(right, 3), round(top, 3)],
                    "sampleSpacingM": step_m,
                    "sampleCount": len(samples),
                    "validPixelRatio": round(float(valid.sum()) / float(valid.size), 6),
                    "minCanopyHeightM": round(float(np.min(valid_values)), 3),
                    "medianCanopyHeightM": round(float(np.median(valid_values)), 3),
                    "p90CanopyHeightM": round(float(np.percentile(valid_values, 90)), 3),
                    "p95CanopyHeightM": round(float(np.percentile(valid_values, 95)), 3),
                    "maxCanopyHeightM": round(float(np.max(valid_values)), 3),
                },
                "limitations": [
                    "This is a model-derived canopy-height estimate, not direct LiDAR measurement.",
                    "Target-tile observation date must be resolved from the metadata GeoJSON before use.",
                    "Cloud/invalid mask semantics and pixel values require local validation.",
                    "One 5 m sample grid is evidence for this test AOI only; it is not a nationwide canopy model.",
                    "CanopyVerified=false and flightApproved=false; do not use this probe as obstacle-clearance approval."
                ],
                "canopyVerified": False,
                "flightApproved": False,
            }

    (out / "chmv2-target-tile-probe.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps({
        "status": report["status"],
        "quadkey": tile,
        "validPixelRatio": report["aoi"]["validPixelRatio"],
        "sampleCount": report["aoi"]["sampleCount"],
        "medianCanopyHeightM": report["aoi"]["medianCanopyHeightM"],
        "p95CanopyHeightM": report["aoi"]["p95CanopyHeightM"],
        "metadataStatus": metadata_status,
        "canopyVerified": False,
        "flightApproved": False
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
