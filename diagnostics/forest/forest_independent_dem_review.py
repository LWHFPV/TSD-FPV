"""Read-only comparison of archived terrain samples with an independent DSM; no altitude conversion."""
import argparse, hashlib, json, math, statistics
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

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("archive");p.add_argument("raster");p.add_argument("output",type=Path)
    a=p.parse_args()
    result=compare(a.archive,a.raster)
    a.output.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
    print("INDEPENDENT_DEM_COMPARISON",json.dumps(result,ensure_ascii=False))
