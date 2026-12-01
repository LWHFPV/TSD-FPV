"""Archive-backed terrain scenario screening; all outputs are simulation only."""
import argparse
import copy
import json
import math
from collections import Counter
from datetime import datetime
from pathlib import Path
from forest_adaptive_survey_planner import _ll, plan_adaptive_missions, G, review_wind
from forest_evidence_adapter import Evidence, EXPECTED_SHA

CENTER={"lat":37.71163,"lng":127.07878}
RADIUS=1000
STEP=50
SCENARIOS=("downhill","uphill","ridge_flanks","valley_junction")
DIRECTIONS=((1,0),(1,1),(0,1),(-1,1),(-1,0),(-1,-1),(0,-1),(1,-1))
AS_OF=datetime.fromisoformat("2026-12-01T00:00:00+00:00")
FORECAST=datetime.fromisoformat("2026-12-01T03:00:00+00:00")
TARGET=20

def collect_grid(evidence):
    grid={}
    missing=[]
    for x in range(-RADIUS,RADIUS+1,STEP):
        for y in range(-RADIUS,RADIUS+1,STEP):
            if x*x+y*y>RADIUS*RADIUS: continue
            p=_ll(CENTER,x,y)
            try: z=evidence.elevation(p["lat"],p["lng"])
            except ValueError as exc:
                missing.append({"eastM":x,"northM":y,"error":str(exc)})
                continue
            grid[x,y]={"point":p,"elevationM":z}
    return grid,missing

def classify(grid):
    out={name:[] for name in SCENARIOS}
    for (x,y),record in sorted(grid.items()):
        # Full 50m square must remain inside the 1km circle.
        if any((x+dx)**2+(y+dy)**2>RADIUS**2 for dx in (-25,25) for dy in (-25,25)): continue
        neighbors=[(x+dx*STEP,y+dy*STEP) for dx,dy in DIRECTIONS]
        if any(p not in grid for p in neighbors): continue
        z=record["elevationM"]
        zs=[grid[p]["elevationM"] for p in neighbors]
        # Use cardinal 50m steps for the ascent/descent classes.
        high=max((0,2,4,6),key=lambda i:zs[i])
        low=min((0,2,4,6),key=lambda i:zs[i])
        def candidate(name,home_key,metric,details):
            out[name].append({"eastM":x,"northM":y,"center":record["point"],
                "centerElevationM":z,"home":grid[home_key]["point"],
                "homeElevationM":grid[home_key]["elevationM"],"score":metric,"terrainIndicators":details})
        if zs[high]-z>=5:
            candidate("downhill",neighbors[high],zs[high]-z,{"homeToCenterDeltaM":z-zs[high],"horizontalStepM":50})
        if z-zs[low]>=5:
            candidate("uphill",neighbors[low],z-zs[low],{"homeToCenterDeltaM":z-zs[low],"horizontalStepM":50})
        # Opposing flanks are lower than center, and the cross-axis is stronger than along-axis.
        for i in sorted(range(4),key=lambda k:min(z-zs[k],z-zs[k+4]),reverse=True):
            flank=min(z-zs[i],z-zs[i+4])
            along=max(0,z-zs[(i+2)%8],z-zs[(i+6)%8])
            if flank>=3 and flank>along+1:
                candidate("ridge_flanks",(x,y),flank,{"opposingFlankDropsM":[z-zs[i],z-zs[i+4]],"crossAxisIndex":i,"alongAxisDropM":along})
                break
        # Junction proxy: three directional troughs with higher adjacent banks;
        # one lower downstream arm and two higher upstream arms.
        # Compare elevations interpolated at a common 50m radius, avoiding diagonal distance bias.
        # Diagonal values are linearly interpolated from center to the 70.7m sample.
        ring=[v if i%2==0 else z+(v-z)/math.sqrt(2) for i,v in enumerate(zs)]
        troughs=[i for i,v in enumerate(ring) if min(ring[(i-1)%8],ring[(i+1)%8])-v>=1.5]
        upstream=[i for i in troughs if ring[i]-z>=1]
        downstream=[i for i in troughs if z-ring[i]>=1]
        if len(upstream)>=2 and downstream:
            candidate("valley_junction",(x,y),float(len(troughs)),{"troughDirections":troughs,
                "upstreamDirections":upstream,"downstreamDirections":downstream,"ringElevationsM":ring,
                "classification":"morphological_proxy_not_hydrologically_verified"})
    return out

def drainage_junctions(evidence, grid):
    """D8 steepest descent on a buffered DEM grid; no sink filling or invented channels."""
    buffer=500
    flow_grid=dict(grid)
    for x in range(-RADIUS-buffer,RADIUS+buffer+1,STEP):
        for y in range(-RADIUS-buffer,RADIUS+buffer+1,STEP):
            if (x,y) in flow_grid: continue
            p=_ll(CENTER,x,y)
            try: z=evidence.elevation(p["lat"],p["lng"])
            except ValueError: continue
            flow_grid[x,y]={"point":p,"elevationM":z}
    downstream={}
    incoming={k:[] for k in flow_grid}
    accumulation={k:1 for k in flow_grid}
    for (x,y),record in flow_grid.items():
        z=record["elevationM"]; choices=[]
        for dx,dy in DIRECTIONS:
            q=(x+dx*STEP,y+dy*STEP)
            if q not in flow_grid: continue
            drop=z-flow_grid[q]["elevationM"]
            if drop>0.01: choices.append((drop/(STEP*math.hypot(dx,dy)),q))
        if choices:
            q=max(choices)[1]; downstream[x,y]=q; incoming[q].append((x,y))
    for p in sorted(flow_grid,key=lambda p:flow_grid[p]["elevationM"],reverse=True):
        if p in downstream: accumulation[downstream[p]]+=accumulation[p]
    candidates=[]
    for (x,y),record in sorted(grid.items()):
        p=(x,y)
        if any((x+dx)**2+(y+dy)**2>RADIUS**2 for dx in (-25,25) for dy in (-25,25)):continue
        if p not in downstream:continue
        branches=sorted((q for q in incoming[p] if accumulation[q]>=3),key=lambda q:(-accumulation[q],q))
        if len(branches)<2:continue
        # Reject nearly parallel incoming branches; require at least 90 degrees of separation.
        pairs=[(a,b) for i,a in enumerate(branches) for b in branches[i+1:]
               if (a[0]-x)*(b[0]-x)+(a[1]-y)*(b[1]-y)<=0]
        if not pairs:continue
        a,b=max(pairs,key=lambda pair:min(accumulation[q] for q in pair))
        d=downstream[p]
        # Local concavity across the drainage direction: opposing higher banks.
        dx,dy=(d[0]-x)//STEP,(d[1]-y)//STEP
        banks=[(x-dy*STEP,y+dx*STEP),(x+dy*STEP,y-dx*STEP)]
        if any(q not in flow_grid for q in banks):continue
        rises=[flow_grid[q]["elevationM"]-record["elevationM"] for q in banks]
        if min(rises)<1:continue
        candidates.append({"eastM":x,"northM":y,"center":record["point"],
            "centerElevationM":record["elevationM"],"home":record["point"],"homeElevationM":record["elevationM"],
            "score":min(accumulation[a],accumulation[b]),
            "terrainIndicators":{"classification":"D8_confluence_with_opposing_banks_not_field_verified",
                "upstreamCells":[list(a),list(b)],"upstreamAccumulationCells":[accumulation[a],accumulation[b]],
                "downstreamCell":list(d),"opposingBankRisesM":rises,"totalAccumulationCells":accumulation[p],
                "bufferM":buffer,"minimumBranchCells":3}})
    return candidates

def select_spread(candidates,limit=TARGET):
    if not candidates:return []
    remaining=sorted(candidates,key=lambda c:(-c["score"],c["eastM"],c["northM"]))
    chosen=[remaining.pop(0)]
    while remaining and len(chosen)<limit:
        def key(c):
            nearest=min((c["eastM"]-p["eastM"])**2+(c["northM"]-p["northM"])**2 for p in chosen)
            return nearest,c["score"],-c["eastM"],-c["northM"]
        p=max(remaining,key=key)
        remaining.remove(p);chosen.append(p)
    return chosen

def corners_at(x,y):
    return [_ll(CENTER,x+dx,y+dy) for dx,dy in ((-25,-25),(25,-25),(25,25),(-25,25))]

def wind_variant(weather):
    w=copy.deepcopy(weather)
    values=w["values"]
    values["wind_direction_10m"]=(values["wind_direction_10m"]+90)%360
    values["wind_speed_10m"]+=2
    values["wind_gusts_10m"] = max(values["wind_speed_10m"],values["wind_gusts_10m"]+2)
    return w

def run_case(evidence,candidate,height_m=80):
    corners=corners_at(candidate["eastM"],candidate["northM"])
    out={**candidate,"corners":corners,"flightApproved":False,"batteryEstimatePct":None,"canopyVerified":False,"testHeightM":height_m}
    try:
        result=plan_adaptive_missions(corners,candidate["home"],evidence,AS_OF,FORECAST,
          canopy_m=10,height_m=height_m,speed_mps=5,side_target_pct=80,front_target_pct=70,
          altitude_mode="takeoff",max_waypoints=200)
    except ValueError as exc:
        return {**out,"status":"planner_rejected","error":str(exc)}
    if result.get("error"):
        return {**out,"status":"planner_rejected","error":result["error"],
                "cause":result.get("cause",{}).get("rejectionCounts",result.get("rejectionCounts",{}))}
    if result["flightApproved"] is not False or result["batteryEstimatePct"] is not None or result["canopyVerified"] is not False:
        raise AssertionError("UNSAFE_RESULT_FLAGS")
    sorties=[]
    for s in result["missions"]:
        m=s["mission"];overlap=s["overlap"];terrain=s["terrain"]
        if not (2<=len(m["waypoints"])<=200 and overlap["frontBelowTarget"]==0 and overlap["sideBelowTarget"]==0):
            raise AssertionError("ACCEPTED_MISSION_VIOLATES_CONSTRAINTS")
        baseline=s["windReview"]
        # Independently repeat wind-vector calculations using the unchanged route.
        modified=review_wind(m,wind_variant(terrain["weather"]))
        if baseline["windDirectionFromDeg"]==modified["windDirectionFromDeg"] or modified["flightApproved"] is not False:
            raise AssertionError("WIND_VARIANT_NOT_APPLIED")
        def brief(v):
            return {k:v[k] for k in ("windDirectionFromDeg","windSpeed10mMps","windGust10mMps","maxHeadwindMps",
                 "maxCrosswindMps","maxRequiredAirspeedMps","maxGustRequiredAirspeedMps","pathAdjustmentApplied","flightApproved")}
        sorties.append({"waypoints":len(m["waypoints"]),"frontMinPct":overlap["frontMinPct"],
            "sideMinPct":overlap["sideMinPct"],"routeAGLMinM":terrain["routeAGLMinM"],
            "baselineWind":brief(baseline),"modifiedWind":brief(modified),
            "windScenarioOnly":True,"windDrivenGeometryReplanned":False})
    coverage=result["modeledCoverageReview"]
    gap=bool(coverage.get("error") or coverage.get("uncoveredSampleCount",0) or coverage.get("unpartitionedSampleCount",0)
             or coverage.get("ownPartitionUncoveredSampleCount",0)
             or (coverage.get("sharedPartitionSampleCount",0)>0 and not coverage.get("allSampledSeamsDualCovered")))
    return {**out,"status":"coverage_gap_or_unverified" if gap else "model_constraints_met",
        "missionCount":result["missionCount"],"totalWaypointCount":result["totalWaypointCount"],
        "modeledCoverage":coverage,"sorties":sorties}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive")
    parser.add_argument("--scenario",choices=SCENARIOS,required=True)
    parser.add_argument("--output",required=True)
    parser.add_argument("--wind-geometry",action="store_true",help="Compare four row bearings on the same terrain and settings")
    args=parser.parse_args()
    evidence=Evidence(args.archive,EXPECTED_SHA)
    grid,missing=collect_grid(evidence)
    categories=classify(grid)
    morphology_count=len(categories["valley_junction"])
    drainage=drainage_junctions(evidence,grid)
    known={(c["eastM"],c["northM"]) for c in categories["valley_junction"]}
    categories["valley_junction"].extend(c for c in drainage if (c["eastM"],c["northM"]) not in known)
    selected=select_spread(categories[args.scenario])
    cases=[]
    for c in selected:
        case=run_case(evidence,c)
        if args.wind_geometry:
            from forest_wind_geometry_review import compare_bearings
            case["windGeometryReview"]=compare_bearings(corners_at(c["eastM"],c["northM"]),c["home"],evidence,AS_OF,FORECAST,
                canopy_m=10,height_m=80,speed_mps=5,side_target_pct=80,front_target_pct=70,altitude_mode="takeoff",max_waypoints=200)
            review=case["windGeometryReview"]
            print("WIND_GEOMETRY_CASE",json.dumps({"scenario":args.scenario,"eastM":c["eastM"],"northM":c["northM"],
                "baselineBearing":review["baselineSelectedBearingDeg"],"modifiedBearing":review["modifiedSelectedBearingDeg"],
                "changed":review["windDrivenGeometryChanged"],"baselineEastWestAccepted":review["baselineEastWestCandidateAccepted"],
                "modifiedPeakGust":review["modifiedPeakGustAirspeedMps"],"modifiedPeakGustOnOldBearing":review["modifiedPeakGustAirspeedOnBaselineSelectionMps"],
                "candidateStatuses":{str(v["bearingDeg"]):v["status"] for v in review["candidates"]}}),flush=True)
        cases.append(case)
        print(args.scenario,c["eastM"],c["northM"],case["status"],case.get("totalWaypointCount"),case.get("error"),json.dumps(case.get("cause",{})),flush=True)
        if args.scenario=="uphill" and case["status"]=="planner_rejected":
            case["heightSensitivity"]=[run_case(evidence,c,height_m=h) for h in (100,120)]
            print("UPHILL_HEIGHT_SENSITIVITY",json.dumps({"eastM":c["eastM"],"northM":c["northM"],"baselineError":case.get("error"),"baselineCause":case.get("cause"),"alternatives":[{"heightM":r["testHeightM"],"status":r["status"],"error":r.get("error"),"totalWaypointCount":r.get("totalWaypointCount")} for r in case["heightSensitivity"]]}),flush=True)
    counts=Counter(c["status"] for c in cases)
    report={"schema":"tsd.forest.terrain-batch-review/1","scenario":args.scenario,
        "center":CENTER,"radiusM":RADIUS,"gridStepM":STEP,"gridValid":len(grid),"gridMissing":missing,
        "candidateCounts":{k:len(v) for k,v in categories.items()},"valleyMorphologyCandidateCount":morphology_count,"valleyDrainageCandidateCount":len(drainage),"requiredCases":TARGET,"executedCases":len(cases),
        "statusCounts":dict(counts),"caseQuotaMet":len(cases)>=TARGET,
        "modelPassCount":counts["model_constraints_met"],
        "windRepeatedCases":sum("sorties" in c for c in cases),"windDrivenGeometryReplanned":False,
        "windGeometryComparisonEnabled":args.wind_geometry,
        "windGeometryComparedCases":sum("windGeometryReview" in c for c in cases),
        "windGeometryChangedCases":sum(c.get("windGeometryReview",{}).get("windDrivenGeometryChanged",False) for c in cases),
        "windGeometryEligibleCases":sum(c.get("windGeometryReview",{}).get("baselineSelectedBearingDeg") is not None for c in cases),
        "terrainClassVerifiedOnSite":False,"flightApproved":False,"canopyVerified":False,"batteryEstimatePct":None,
        "settings":{"heightM":80,"canopyAssumptionM":10,"speedMps":5,"sideTargetPct":80,"frontTargetPct":70,"photoIntervalS":2,"maxWaypoints":200},
        "limitations":["Terrain classes are DEM morphological screening, not verified hydrology or actual ridge/valley survey.",
            "50m grid spacing is not native DEM resolution. Each case is a 50m square within 1km of the archive reference point.",
            "Wind sensitivity repeats only vector projection on unchanged geometry; modified weather is hypothetical, not a new forecast.",
            "Rejected plans and coverage gaps count as executed trials, not passes. Missing candidate quotas are not filled with synthetic sites.",
            "D8 confluences are buffered DEM drainage proxies, not verified stream junctions; no artificial sink filling is used.",
            "Uphill 100m/120m sensitivity trials are separate from the original 80m pass count, not recommended flight heights.",
            "No verified battery estimate, current canopy, actual camera cadence or flight approval."],"cases":cases}
    Path(args.output).parent.mkdir(parents=True,exist_ok=True)
    Path(args.output).write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")
    print("TERRAIN_BATCH_SUMMARY",json.dumps({k:report[k] for k in ("scenario","gridValid","candidateCounts","executedCases","statusCounts","windRepeatedCases","caseQuotaMet","windGeometryComparedCases","windGeometryChangedCases","windGeometryEligibleCases")}),flush=True)

if __name__=="__main__":
    main()
