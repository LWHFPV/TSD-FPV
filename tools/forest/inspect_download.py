"""Stream-audit an official occurrence archive without publishing individual records."""
import csv
import hashlib
import io
import json
import math
import pathlib
import re
import sqlite3
import tempfile
import zipfile

LIMIT = 200 * 1024 * 1024
EXPANDED_LIMIT = 2 * 1024 * 1024 * 1024
MAX_RATIO = 100
SAMPLE_STRIDE = 1000
MAX_COORDINATE_SAMPLES = 20000
REQUIRED = {
    "발생관리기관코드", "지역X좌표", "지역Y좌표", "국가지점번호",
    "PNU코드", "발생경급수치", "고사목구분", "감염목구분", "조사일자",
}


def normalize(value):
    return re.sub(r"\s+", "", str(value)).lstrip("\ufeff").upper()


def inspect_header(raw):
    if not raw:
        raise ValueError("Empty CSV member")
    for encoding in ("utf-8-sig", "cp949"):
        try:
            first = raw.splitlines()[0].decode(encoding)
            cols = next(csv.reader([first]))
        except (UnicodeError, StopIteration, IndexError, csv.Error):
            continue
        present = {normalize(x) for x in cols}
        matched = REQUIRED <= present
        return {
            "encodingCandidate": encoding,
            "header": cols,
            "schemaVerified": matched,
            "missingRequiredColumns": sorted(REQUIRED - present),
        }
    raise ValueError("CSV header encoding could not be decoded")


def parse_number(value):
    if value is None:
        return None
    text = str(value).strip().replace(",", "")
    if not text or text.upper() in {"NULL", "N/A", "NA", "-", "NONE"}:
        return None
    try:
        number = float(text)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def parse_survey_date(value):
    if value is None or not str(value).strip():
        return None
    text = str(value).strip()
    digits = re.sub(r"\D", "", text)
    candidates = []
    if len(digits) >= 8:
        candidates.append(digits[:8])
    candidates.append(text[:10])
    for candidate in candidates:
        for fmt in ("%Y%m%d", "%Y-%m-%d", "%Y.%m.%d", "%Y/%m/%d"):
            try:
                from datetime import datetime
                return datetime.strptime(candidate, fmt).date().isoformat()
            except ValueError:
                pass
    return None


def _create_digest_index():
    handle = tempfile.NamedTemporaryFile(prefix="forest-occurrence-", suffix=".sqlite", delete=False)
    path = pathlib.Path(handle.name)
    handle.close()
    connection = sqlite3.connect(path)
    connection.execute("PRAGMA journal_mode=OFF")
    connection.execute("PRAGMA synchronous=OFF")
    connection.execute("CREATE TABLE exact_rows (digest BLOB PRIMARY KEY) WITHOUT ROWID")
    return connection, path


def _scan_csv(stream, encoding, digest_db, samples):
    row_count = 0
    missing_xy = 0
    invalid_xy = 0
    valid_xy = 0
    missing_date = 0
    invalid_date = 0
    malformed_rows = 0
    x_min = x_max = y_min = y_max = None
    date_min = date_max = None
    local_samples = 0
    digest_batch = []
    duplicate_rows = 0
    with io.TextIOWrapper(stream, encoding=encoding, newline="") as text:
        reader = csv.DictReader(text)
        fields = reader.fieldnames or []
        field_map = {normalize(name): name for name in fields if name is not None}
        if not REQUIRED <= set(field_map):
            raise ValueError("Required occurrence fields missing during row scan")
        x_field = field_map[normalize("지역X좌표")]
        y_field = field_map[normalize("지역Y좌표")]
        date_field = field_map[normalize("조사일자")]
        for row in reader:
            if row is None or not any(str(v).strip() for v in row.values() if v is not None):
                continue
            row_count += 1
            if None in row:
                malformed_rows += 1
            canonical = "\x1f".join(
                "" if row.get(name) is None else str(row.get(name)).strip()
                for name in fields if name is not None
            )
            digest_batch.append((hashlib.sha256(canonical.encode("utf-8")).digest(),))
            if len(digest_batch) >= 5000:
                cursor = digest_db.executemany("INSERT OR IGNORE INTO exact_rows(digest) VALUES (?)", digest_batch)
                duplicate_rows += len(digest_batch) - cursor.rowcount
                digest_batch.clear()

            x_raw, y_raw = row.get(x_field), row.get(y_field)
            x, y = parse_number(x_raw), parse_number(y_raw)
            if x is None or y is None:
                if x_raw is None or y_raw is None or not str(x_raw).strip() or not str(y_raw).strip():
                    missing_xy += 1
                else:
                    invalid_xy += 1
            else:
                valid_xy += 1
                x_min = x if x_min is None else min(x_min, x)
                x_max = x if x_max is None else max(x_max, x)
                y_min = y if y_min is None else min(y_min, y)
                y_max = y if y_max is None else max(y_max, y)
                if len(samples) < MAX_COORDINATE_SAMPLES and (row_count == 1 or row_count % SAMPLE_STRIDE == 0):
                    samples.append((x, y))
                    local_samples += 1

            survey_date = parse_survey_date(row.get(date_field))
            if survey_date is None:
                if row.get(date_field) is None or not str(row.get(date_field)).strip():
                    missing_date += 1
                else:
                    invalid_date += 1
            else:
                date_min = survey_date if date_min is None else min(date_min, survey_date)
                date_max = survey_date if date_max is None else max(date_max, survey_date)

        if digest_batch:
            cursor = digest_db.executemany("INSERT OR IGNORE INTO exact_rows(digest) VALUES (?)", digest_batch)
            duplicate_rows += len(digest_batch) - cursor.rowcount

    return {
        "rowCount": row_count,
        "validCoordinateRows": valid_xy,
        "missingCoordinateRows": missing_xy,
        "invalidCoordinateRows": invalid_xy,
        "missingSurveyDateRows": missing_date,
        "invalidSurveyDateRows": invalid_date,
        "malformedRows": malformed_rows,
        "duplicateRowsEncounteredAgainstPriorArchiveRows": duplicate_rows,
        "coordinateSampleCount": local_samples,
        "xRange": {"min": x_min, "max": x_max},
        "yRange": {"min": y_min, "max": y_max},
        "surveyDateRange": {"min": date_min, "max": date_max},
    }


def coordinate_plausibility(samples):
    if not samples:
        return {
            "candidateEpsg": "EPSG:5186",
            "status": "not_evaluated_no_coordinate_samples",
            "sourceCrsVerified": False,
        }
    try:
        from pyproj import Transformer
    except ImportError:
        return {
            "candidateEpsg": "EPSG:5186",
            "status": "not_evaluated_pyproj_unavailable",
            "sourceCrsVerified": False,
        }
    transform = Transformer.from_crs("EPSG:5186", "EPSG:4326", always_xy=True)
    orders = {
        "X=easting,Y=northing": [0, 0, 0],
        "X=northing,Y=easting": [0, 0, 0],
    }
    for x, y in samples:
        for label, easting, northing in (
            ("X=easting,Y=northing", x, y),
            ("X=northing,Y=easting", y, x),
        ):
            try:
                lon, lat = transform.transform(easting, northing, errcheck=True)
                if not (math.isfinite(lat) and math.isfinite(lon)):
                    continue
                orders[label][0] += 1
                if 32 <= lat <= 39.5 and 124 <= lon <= 132:
                    orders[label][1] += 1
                if 33.14 <= lat <= 38.33 and 126 <= lon <= 128:
                    orders[label][2] += 1
            except Exception:
                continue
    evaluated = {}
    for label, (valid, korea, area) in orders.items():
        evaluated[label] = {
            "transformedSamples": valid,
            "withinSouthKorea": korea,
            "withinSouthKoreaRate": round(korea / valid, 6) if valid else None,
            "withinEPSG5186AreaOfUse": area,
            "withinEPSG5186AreaOfUseRate": round(area / valid, 6) if valid else None,
        }
    rates = [(v["withinSouthKoreaRate"] or 0, k) for k, v in evaluated.items()]
    rates.sort(reverse=True)
    best_rate, best_order = rates[0]
    other_rate = rates[1][0]
    strong = best_rate >= 0.95 and best_rate - other_rate >= 0.50
    return {
        "candidateEpsg": "EPSG:5186",
        "candidateDefinition": "+proj=tmerc +lat_0=38 +lon_0=127 +k=1 +x_0=200000 +y_0=600000 +ellps=GRS80 +units=m",
        "sampleCount": len(samples),
        "axisOrderTests": evaluated,
        "mostPlausibleAxisOrder": best_order if strong else None,
        "status": "strong_spatial_plausibility_only" if strong else "ambiguous_or_out_of_bounds",
        "sourceCrsVerified": False,
        "warning": "Spatial plausibility does not prove the dataset-specific CRS or axis order; Forestry Agency confirmation or an authoritative source-side PRJ/schema is still required.",
    }


def _audit_member(z, item, digest_db, samples):
    with z.open(item) as stream:
        header = inspect_header(stream.read(8192))
    member = {
        "csvMember": pathlib.PurePosixPath(item.filename).name,
        "csvSize": item.file_size,
        **header,
    }
    if not header["schemaVerified"]:
        member["rowAuditStatus"] = "not_run_schema_unverified"
        return member
    with z.open(item) as stream:
        member.update(_scan_csv(stream, header["encodingCandidate"], digest_db, samples))
    member["rowAuditStatus"] = "complete"
    return member


def inspect_download(file):
    file = pathlib.Path(file)
    size = file.stat().st_size
    if not 0 < size <= LIMIT:
        raise ValueError("Unexpected file size")
    digest = hashlib.sha256()
    with file.open("rb") as stream:
        head = stream.read(8192)
        stream.seek(0)
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    base = {"size": size, "sha256": digest.hexdigest(), "magicHex": head[:8].hex()}
    digest_db, db_path = _create_digest_index()
    samples = []
    members = []
    total_rows = total_valid_xy = total_missing_xy = total_invalid_xy = 0
    total_missing_date = total_invalid_date = total_malformed = total_duplicates = 0
    global_x_min = global_x_max = global_y_min = global_y_max = None
    global_date_min = global_date_max = None
    try:
        if zipfile.is_zipfile(file):
            with zipfile.ZipFile(file) as z:
                infos = z.infolist()
                expanded = sum(i.file_size for i in infos)
                compressed = sum(i.compress_size for i in infos)
                if len(infos) > 1000 or expanded > EXPANDED_LIMIT or expanded > MAX_RATIO * max(1, compressed):
                    raise ValueError(f"Archive limits: members={len(infos)}, expanded={expanded}, compressed={compressed}")
                candidates = [i for i in infos if not i.is_dir() and i.filename.lower().endswith(".csv")]
                if not candidates:
                    raise ValueError("Archive contains no CSV")
                if len({i.filename for i in candidates}) != len(candidates):
                    raise ValueError("Duplicate archive member paths")
                for item in candidates:
                    if item.flag_bits & 1:
                        raise ValueError("Encrypted archive not supported")
                    if item.file_size <= 0 or item.file_size > EXPANDED_LIMIT or item.file_size > MAX_RATIO * max(1, item.compress_size):
                        raise ValueError("CSV member size invalid")
                    member = _audit_member(z, item, digest_db, samples)
                    members.append(member)
                    if member.get("rowAuditStatus") != "complete":
                        continue
                    total_rows += member["rowCount"]
                    total_valid_xy += member["validCoordinateRows"]
                    total_missing_xy += member["missingCoordinateRows"]
                    total_invalid_xy += member["invalidCoordinateRows"]
                    total_missing_date += member["missingSurveyDateRows"]
                    total_invalid_date += member["invalidSurveyDateRows"]
                    total_malformed += member["malformedRows"]
                    total_duplicates += member["duplicateRowsEncounteredAgainstPriorArchiveRows"]
                    xr, yr, dr = member["xRange"], member["yRange"], member["surveyDateRange"]
                    if xr["min"] is not None:
                        global_x_min = xr["min"] if global_x_min is None else min(global_x_min, xr["min"])
                        global_x_max = xr["max"] if global_x_max is None else max(global_x_max, xr["max"])
                    if yr["min"] is not None:
                        global_y_min = yr["min"] if global_y_min is None else min(global_y_min, yr["min"])
                        global_y_max = yr["max"] if global_y_max is None else max(global_y_max, yr["max"])
                    if dr["min"] is not None:
                        global_date_min = dr["min"] if global_date_min is None else min(global_date_min, dr["min"])
                        global_date_max = dr["max"] if global_date_max is None else max(global_date_max, dr["max"])
                digest_db.commit()
                matched = sum(bool(m["schemaVerified"]) for m in members)
                all_schema = matched == len(candidates)
                all_rows = all_schema and all(m.get("rowAuditStatus") == "complete" for m in members)
                unique_rows = digest_db.execute("SELECT COUNT(*) FROM exact_rows").fetchone()[0]
                duplicate_total = max(0, total_rows - unique_rows) if all_rows else total_duplicates
                return {
                    **base,
                    "expandedSize": expanded,
                    "memberCount": len(infos),
                    "container": "zip",
                    "csvMemberCount": len(candidates),
                    "schemaVerified": all_schema,
                    "matchedCsvCount": matched,
                    "allCsvSchemasVerified": all_schema,
                    "rowAuditComplete": all_rows,
                    "rowCount": total_rows,
                    "validCoordinateRows": total_valid_xy,
                    "missingCoordinateRows": total_missing_xy,
                    "invalidCoordinateRows": total_invalid_xy,
                    "missingSurveyDateRows": total_missing_date,
                    "invalidSurveyDateRows": total_invalid_date,
                    "malformedRows": total_malformed,
                    "exactDuplicateRows": duplicate_total,
                    "xRange": {"min": global_x_min, "max": global_x_max},
                    "yRange": {"min": global_y_min, "max": global_y_max},
                    "surveyDateRange": {"min": global_date_min, "max": global_date_max},
                    "coordinatePlausibility": coordinate_plausibility(samples),
                    "duplicateAuditStatus": "exact_row_hash_checked_archive_wide" if all_rows else "incomplete",
                    "duplicateScope": "Exact SHA-256 of all original columns across every scanned CSV member; repeated rows are counted but never removed from the source archive.",
                    "coverageComplete": False,
                    "sourceCrsVerified": False,
                    "observationAsOf": None,
                    "members": members,
                }

        header = inspect_header(head)
        with file.open("rb") as stream:
            member = _scan_csv(stream, header["encodingCandidate"], digest_db, samples) if header["schemaVerified"] else None
        if member is None:
            return {**base, "container": "plain", **header, "rowAuditComplete": False, "coverageComplete": False}
        return {
            **base, "container": "plain", **header, **member,
            "rowAuditComplete": True, "coordinatePlausibility": coordinate_plausibility(samples),
            "duplicateAuditStatus": "exact_row_hash_checked", "duplicateScope": "Exact SHA-256 of all original columns; repeated rows are counted but never removed from the source archive.", "coverageComplete": False,
            "sourceCrsVerified": False, "observationAsOf": None,
        }
    finally:
        digest_db.close()
        try:
            db_path.unlink()
        except FileNotFoundError:
            pass


if __name__ == "__main__":
    import sys
    try:
        print(json.dumps(inspect_download(sys.argv[1]), ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"inspectionError": str(exc)[:500]}, ensure_ascii=False))
        sys.exit(1)
