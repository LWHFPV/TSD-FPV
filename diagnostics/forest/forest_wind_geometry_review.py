"""Compare alternative survey-row bearings under archived and hypothetical wind vectors.
Simulation screening only. Not an aircraft performance model or operational flight plan.
"""
import math
from forest_adaptive_survey_planner import plan_adaptive_missions, review_wind
from forest_terrain_batch_review import wind_variant

BEARINGS=(90,0,45,135)

def coverage_pass(coverage):
    """Fail closed: complete, internally consistent modeled sample evidence is required."""
    if not isinstance(coverage,dict) or coverage.get("error") is not None:
        return False
    if any(coverage.get(k) is not False for k in ("flightApproved","crossMissionCameraOverlapVerified","actualImageFootprintContinuityVerified")):
        return False
    n=coverage.get("sampleCount")
    spacing=coverage.get("spacingM")
    if type(n) is not int or not 0<n<=100000 or type(spacing) not in (int,float) or not math.isfinite(spacing) or spacing<=0:
        return False
    keys=("unpartitionedSampleCount","uncoveredSampleCount","ownPartitionUncoveredSampleCount","sharedPartitionSampleCount","sharedPartitionDualCoveredSampleCount")
    if any(type(coverage.get(k)) is not int or not 0<=coverage[k]<=n for k in keys):
        return False
    unpartitioned,uncovered,own_missing,seam,dual=(coverage[k] for k in keys)
    if dual>seam or seam>n-unpartitioned or own_missing>n-unpartitioned:
        return False
    pct=coverage.get("modeledCoveragePct")
    dual_pct=coverage.get("sharedPartitionDualCoveredPct")
    def pct_matches(value,expected):
        return type(value) in (int,float) and math.isfinite(value) and abs(value-expected)<=0.00011
    if not pct_matches(pct,100*(n-uncovered)/n):
        return False
    if seam:
        if not pct_matches(dual_pct,100*dual/seam):return False
    elif "sharedPartitionDualCoveredPct" not in coverage or dual_pct is not None:
        return False
    if coverage.get("allSampledSeamsDualCovered") is not (seam>0 and dual==seam):
        return False
    return unpartitioned==uncovered==own_missing==0 and seam==dual

def summarize_wind(result, modified=False):
    reviews=[]
    for sortie in result["missions"]:
        weather=sortie["terrain"]["weather"]
        if modified: weather=wind_variant(weather)
        reviews.append(review_wind(sortie["mission"],weather))
    return {"directionFromDeg":reviews[0]["windDirectionFromDeg"],
        "speedMps":reviews[0]["windSpeed10mMps"],"gustMps":reviews[0]["windGust10mMps"],
        "maxCrosswindMps":max(v["maxCrosswindMps"] for v in reviews),
        "maxHeadwindMps":max(v["maxHeadwindMps"] for v in reviews),
        "maxRequiredAirspeedMps":max(v["maxRequiredAirspeedMps"] for v in reviews),
        "maxGustRequiredAirspeedMps":max(v["maxGustRequiredAirspeedMps"] for v in reviews)}

def choose(candidates, weather_key):
    """Minimize modeled peak gust-relative airspeed, then crosswind, then WP count.
    This is a comparison objective, not a verified aircraft operating threshold.
    """
    eligible=[c for c in candidates if c["status"]=="model_constraints_met"]
    if not eligible:return None
    return min(eligible,key=lambda c:(c[weather_key]["maxGustRequiredAirspeedMps"],
        c[weather_key]["maxCrosswindMps"],c["totalWaypointCount"],c["bearingDeg"]!=90,c["bearingDeg"]))

def compare_bearings(corners,home,evidence,as_of,forecast_time,*,return_selected_plan=False,**settings):
    if "row_bearing_deg" in settings:raise ValueError("BEARING_CONTROLLED_BY_COMPARISON")
    candidates=[]
    plans={}
    for bearing in BEARINGS:
        item={"bearingDeg":bearing,"flightApproved":False}
        try:
            r=plan_adaptive_missions(corners,home,evidence,as_of,forecast_time,row_bearing_deg=bearing,**settings)
        except ValueError as exc:
            candidates.append({**item,"status":"planner_rejected","error":str(exc)});continue
        if r.get("error"):
            candidates.append({**item,"status":"planner_rejected","error":r["error"],
                "cause":r.get("cause",{}).get("rejectionCounts",{})});continue
        if r["flightApproved"] is not False or r["batteryEstimatePct"] is not None or r["canopyVerified"] is not False:
            raise AssertionError("UNSAFE_RESULT_FLAGS")
        for s in r["missions"]:
            m=s["mission"];o=s["overlap"]
            if m["settings"]["rowBearingModelDeg"]!=bearing or not 2<=len(m["waypoints"])<=200 or o["frontBelowTarget"] or o["sideBelowTarget"]:
                raise AssertionError("INVALID_CANDIDATE_CONSTRAINTS")
        if not coverage_pass(r["modeledCoverageReview"]):
            candidates.append({**item,"status":"coverage_gap_or_unverified",
                "coverage":r["modeledCoverageReview"]});continue
        if return_selected_plan: plans[bearing]=r
        candidates.append({**item,"status":"model_constraints_met","missionCount":r["missionCount"],
            "totalWaypointCount":r["totalWaypointCount"],"frontMinPct":min(s["overlap"]["frontMinPct"] for s in r["missions"]),
            "sideMinPct":min(s["overlap"]["sideMinPct"] for s in r["missions"]),
            "baselineWind":summarize_wind(r),"modifiedWind":summarize_wind(r,True)})
    original=next(c for c in candidates if c["bearingDeg"]==90)
    first=choose(candidates,"baselineWind");second=choose(candidates,"modifiedWind")
    # Both wind conditions use the same geometry candidate library and the same non-wind settings.
    report={"candidates":candidates,"baselineSelectedBearingDeg":first["bearingDeg"] if first else None,
        "modifiedSelectedBearingDeg":second["bearingDeg"] if second else None,
        "windDrivenGeometryChanged":first is not None and second is not None and first["bearingDeg"]!=second["bearingDeg"],
        "baselinePeakGustAirspeedMps":first["baselineWind"]["maxGustRequiredAirspeedMps"] if first else None,
        "modifiedPeakGustAirspeedMps":second["modifiedWind"]["maxGustRequiredAirspeedMps"] if second else None,
        "modifiedPeakGustAirspeedOnBaselineSelectionMps":first["modifiedWind"]["maxGustRequiredAirspeedMps"] if first else None,
        "baselineEastWestCandidateAccepted":original["status"]=="model_constraints_met",
        "objective":"minimize_peak_gust_relative_airspeed_then_crosswind_then_waypoints",
        "flightApproved":False,"batteryEstimatePct":None,"canopyVerified":False,
        "limitations":["Four discrete row orientations, not continuous global optimization.",
            "Single-point 10m wind-vector screening; gust timing, turbulence, dynamics and obstacles unverified.",
            "Only wind inputs differ when selecting from the same candidate library.",
            "No actual aircraft wind-speed limit, battery estimate or flight clearance is established."]}

    if not return_selected_plan:
        return report
    if first is None:
        return {"error":"NO_WIND_GEOMETRY_CANDIDATE_MET_MODEL_CONSTRAINTS","windGeometryReview":report,
            "flightApproved":False,"batteryEstimatePct":None,"canopyVerified":False}
    result=plans[first["bearingDeg"]]
    result["windGeometrySelection"]={"mode":"archived_baseline_only","selectedBearingDeg":first["bearingDeg"],
        "candidateCount":len(candidates),"eligibleCandidateCount":len(plans),
        "comparison":report,"hypotheticalWindAppliedToReturnedRoute":False,
        "flightApproved":False,"batteryEstimatePct":None}
    return result
