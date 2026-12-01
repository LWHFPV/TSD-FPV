"""Read-only comparison of archived terrain samples with an independent DSM; no altitude conversion."""
import argparse, hashlib, json, math, statistics, zipfile
from pathlib import Path
import rasterio
from forest_evidence_adapter import Evidence, EXPECTED_SHA

SOURCE_URL = "https://copernicus-dem-30m.s3.eu-central-1.amazonaws.com/Copernicus_DSM_COG_10_N37_00_E127_00_DEM/Copernicus_DSM_COG_10_N37_00_E127_00_DEM.tif"
ATTRIBUTION = "Copernicus DEM; produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved"

EXPECTED_DSM_SHA = "4f8fef79da8c18ed9a9a0fb97b3d2695c4681181e013e039d87044e5479f7df6"

def difference_distribution(diffs):
    ordered = sorted(abs(x) for x in diffs)
    def percentile(q):
        index = (len(ordered)-1)*q
        low,high = math.floor(index),math.ceil(index)
        return ordered[low]+(ordered[high]-ordered[low])*(index-low)
    return {"absoluteDifferenceP50M":percentile(.5),"absoluteDifferenceP90M":percentile(.9),
        "absoluteDifferenceP95M":percentile(.95),"absoluteDifferenceP99M":percentile(.99),
        "thresholdCounts":[{"thresholdM":t,"absoluteAtOrAboveCount":sum(abs(x)>=t for x in diffs),
          "copernicusHigherCount":sum(x>=t for x in diffs),"copernicusLowerCount":sum(x<=-t for x in diffs)}
          for t in (5,10,15,20,30)],
        "thresholdsAreDescriptiveNotSafetyLimits":True}

def compare(archive, raster):
    raster_sha = hashlib.sha256(Path(raster).read_bytes()).hexdigest()
    if raster_sha != EXPECTED_DSM_SHA:
        raise ValueError("INDEPENDENT_DSM_HASH_MISMATCH")
    e = Evidence(archive, EXPECTED_SHA)
    audit = e.audit()
    coords = [(float(row["longitude"]), float(row["latitude"])) for row in e.rows]
    original = [float(row["elevation_m"]) for row in e.rows]
    with rasterio.open(raster) as ds:
        if ds.crs is None or ds.crs.to_epsg() not in (4326, 9518) or ds.count != 1:
            raise ValueError("UNEXPECTED_DSM_CRS_OR_BAND")
        if not all(ds.bounds.left <= x < ds.bounds.right and ds.bounds.bottom < y <= ds.bounds.top for x,y in coords):
            raise ValueError("DSM_DOES_NOT_COVER_ARCHIVED_SAMPLES")
        samples = []
        for v in ds.sample(coords, masked=True):
            if bool(v.mask.any()):
                raise ValueError("DSM_NODATA")
            x = float(v[0])
            if not math.isfinite(x) or not -500 <= x <= 9000:
                raise ValueError("INVALID_DSM_SAMPLE")
            samples.append(x)
        meta = {"crs": str(ds.crs), "shape": [ds.height, ds.width], "resolutionDegrees": list(ds.res), "nodata": ds.nodata}
    diffs = [b-a for a,b in zip(original,samples)]
    return {"schema":"tsd.forest.independent-dem-comparison/1",
        "archivedSha256": EXPECTED_SHA, "archiveSampleCount":audit["samples"],
        "independentSource":{"url":SOURCE_URL,"sha256":raster_sha,
            "product":"Copernicus GLO-30 DSM","documentedVerticalDatum":"EGM2008",
            "documentedVerticalCrs":"EPSG:3855","attribution":ATTRIBUTION, "rasterMetadata":meta},
        "comparison":{"sampleCount":len(diffs),"sampling":"nearest source pixels at archived sample positions",
            "differenceDefinition":"Copernicus DSM minus archived Terrarium; uncorrected datums",
            "meanDifferenceM":statistics.mean(diffs),"medianDifferenceM":statistics.median(diffs),
            "meanAbsoluteDifferenceM":statistics.mean(abs(x) for x in diffs),
            "rmseRawDifferenceM":math.sqrt(statistics.mean(x*x for x in diffs)),
            "minDifferenceM":min(diffs),"maxDifferenceM":max(diffs)},
        "differenceDistribution":difference_distribution(diffs),
        "archivedDatumInferred":False,"geoidTransformationVerified":False,
        "terrainAccuracyVerified":False,"absoluteWpmlAltitudeConversionAllowed":False,
        "flightApproved":False,"limitations":["Raw comparison is not a vertical datum conversion or an accuracy measurement against ground control.","DSM includes vegetation and structures; acquisition times and grid sampling differ.","No replacement of archived data or operational export."]}

FIXTURE_SHA="966fcf6e6d74c0b2fd6740692159985cebde5d8923bbab98e099b7d634cf06e4"
def compare_mission_vertices(archive,raster,fixture):
    if hashlib.sha256(Path(fixture).read_bytes()).hexdigest()!=FIXTURE_SHA:
        raise ValueError("MISSION_FIXTURE_HASH_MISMATCH")
    if hashlib.sha256(Path(raster).read_bytes()).hexdigest()!=EXPECTED_DSM_SHA:
        raise ValueError("INDEPENDENT_DSM_HASH_MISMATCH")
    e=Evidence(archive,EXPECTED_SHA)
    with zipfile.ZipFile(fixture) as z:
        def load(name):
            info=z.getinfo(name)
            if info.file_size>6*1024*1024:raise ValueError("FIXTURE_SIZE")
            return json.loads(z.read(info))
        single=load("planner-result.json")
        multi=load("multi-sortie-result.json")
    if multi.get("schema")!="tsd.forest.multi-sortie-plan/1" or multi.get("flightApproved") is not False:
        raise ValueError("MULTI_FIXTURE_CONTRACT")
    groups=[("single",[single["mission"]]),("multi",[s["mission"] for s in multi["missions"]])]
    if [len(g) for _,g in groups]!=[1,8] or [sum(len(m["waypoints"]) for m in g) for _,g in groups]!=[64,1067]:
        raise ValueError("FIXTURE_COUNT")
    result=[]
    with rasterio.open(raster) as ds:
        if ds.crs is None or ds.crs.to_epsg() not in (4326,9518) or ds.count!=1:
            raise ValueError("UNEXPECTED_DSM_CRS_OR_BAND")
        def paired(point):
            x,y=point["lng"],point["lat"]
            if not all(type(v) in (int,float) and math.isfinite(v) for v in (x,y)) or not(ds.bounds.left<=x<ds.bounds.right and ds.bounds.bottom<y<=ds.bounds.top):
                raise ValueError("INVALID_VERTEX_OR_OUTSIDE_DSM")
            raw=next(ds.sample([(x,y)],masked=True))
            if bool(raw.mask.any()):raise ValueError("DSM_NODATA")
            h=float(raw[0])
            if not math.isfinite(h) or not -500<=h<=9000:raise ValueError("INVALID_DSM_SAMPLE")
            return h-e.elevation_nearest(y,x)
        for group,missions in groups:
            absolute=[];relative=[];sorties=[]
            for m in missions:
                if m.get("simulationOnly") is not True or m.get("schema")!="tsd.survey.simulation/1":
                    raise ValueError("SIMULATION_REFERENCE_REQUIRED")
                points=m["waypoints"]
                if not 2<=len(points)<=200 or [p["index"] for p in points]!=list(range(1,len(points)+1)):
                    raise ValueError("INVALID_WAYPOINT_SEQUENCE")
                home_delta=paired(m["home"])
                diff=[paired(p) for p in points]
                rel=[x-home_delta for x in diff]
                absolute.extend(diff);relative.extend(rel)
                sorties.append({"waypointCount":len(points),"homeRawDifferenceM":home_delta,
                    "maxAbsoluteRawDifferenceM":max(map(abs,diff)),
                    "maxAbsoluteRelativeTerrainDifferenceM":max(map(abs,rel))})
            result.append({"group":group,"sortieCount":len(missions),"waypointCount":len(absolute),
                "rawDifferenceDistribution":difference_distribution(absolute),
                "relativeTerrainDifferenceDistribution":difference_distribution(relative),
                "relativeTerrainDifferenceMinM":min(relative),"relativeTerrainDifferenceMaxM":max(relative),
                "sorties":sorties})
    return {"schema":"tsd.forest.independent-dem-mission-vertex-review/1","fixtureArtifactId":15477564622,
        "fixtureSha256":FIXTURE_SHA,"archiveSha256":EXPECTED_SHA,"copernicusSha256":EXPECTED_DSM_SHA,
        "groups":result,"sampling":"nearest pixel in both sources; vertex and home coordinates only",
        "relativeDefinition":"(DSM vertex - DSM home) - (Terrarium vertex - Terrarium home)",
        "continuousRouteClearanceVerified":False,"datumConversionVerified":False,
        "absoluteWpmlAltitudeConversionAllowed":False,"flightApproved":False,
        "limitations":["Repeated vertices are counted as mission occurrences, not independent observations.",
            "Relative differences do not prove accuracy or a safe clearance margin.",
            "No flight plan output, modification or upload."]}

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("archive");p.add_argument("raster");p.add_argument("output",type=Path)
    p.add_argument("--fixture",type=Path);p.add_argument("--mission-output",type=Path)
    a=p.parse_args()
    if bool(a.fixture)!=bool(a.mission_output):p.error("fixture and mission output must be supplied together")
    result=compare(a.archive,a.raster)
    a.output.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
    print("INDEPENDENT_DEM_COMPARISON",json.dumps(result,ensure_ascii=False))
    if a.fixture:
        mission_review=compare_mission_vertices(a.archive,a.raster,a.fixture)
        a.mission_output.write_text(json.dumps(mission_review,ensure_ascii=False,indent=2),encoding="utf-8")
        print("INDEPENDENT_DEM_MISSION_VERTICES",json.dumps(mission_review,ensure_ascii=False))
