"""Aircraft-specific energy scenario screening, NOT calibrated battery prediction or flight approval."""
import math
from forest_adaptive_survey_planner import G, review_wind

SOURCE={"url":"https://www.dji.com/air-3/specs","checkedDate":"2026-12-01",
    "nominalWh":62.6,"referenceFlightMinutes":46,"referenceHoverMinutes":42,
    "referenceFlightSpeedMps":8,"conditions":"Manufacturer sea-level, windless, 100 to 0 percent, APAS/AirSense off; not survey endurance."}
AIRCRAFT_REFERENCES={
    "DJI Mini 4 Pro":{"url":"https://www.dji.com/mini-4-pro/specs","checkedDate":"2026-12-01","nominalWh":18.96,"referenceFlightMinutes":34,"referenceHoverMinutes":30,"referenceFlightSpeedMps":6,"conditions":"Standard Intelligent Flight Battery; no Plus pack. Manufacturer reference, not survey endurance."},
    "DJI Mavic 3 Classic":{"url":"https://www.dji.com/mavic-3-classic/specs","checkedDate":"2026-12-01","nominalWh":77,"referenceFlightMinutes":46,"referenceHoverMinutes":40,"referenceFlightSpeedMps":9,"conditions":"Standard battery. Manufacturer reference, not survey endurance."},
    "DJI Mavic 3 Pro":{"url":"https://www.dji.com/mavic-3-pro/specs","checkedDate":"2026-12-01","nominalWh":77,"referenceFlightMinutes":43,"referenceHoverMinutes":37,"referenceFlightSpeedMps":9,"conditions":"Standard battery. Manufacturer reference, not survey endurance."},
    "DJI Mavic 3 Pro Cine":{"url":"https://www.dji.com/mavic-3-pro/specs","checkedDate":"2026-12-01","nominalWh":77,"referenceFlightMinutes":43,"referenceHoverMinutes":37,"referenceFlightSpeedMps":9,"conditions":"Standard battery. Manufacturer reference, not survey endurance."},
    "DJI Mavic 3E":{"url":"https://enterprise.dji.com/mavic-3-enterprise/specs","checkedDate":"2026-12-01","nominalWh":77,"referenceFlightMinutes":45,"referenceHoverMinutes":38,"referenceFlightSpeedMps":9,"conditions":"Standard 77 Wh battery and standard enterprise propellers; not EU C1 pack. Manufacturer reference, not survey endurance."},
    "DJI Mavic 3T":{"url":"https://enterprise.dji.com/mavic-3-enterprise/specs","checkedDate":"2026-12-01","nominalWh":77,"referenceFlightMinutes":45,"referenceHoverMinutes":38,"referenceFlightSpeedMps":9,"conditions":"Standard 77 Wh battery and standard enterprise propellers; not EU C1 pack. Manufacturer reference, not survey endurance."},
    "DJI Mavic 3M":{"url":"https://enterprise.dji.com/mavic-3-m/specs","checkedDate":"2026-12-01","nominalWh":77,"referenceFlightMinutes":43,"referenceHoverMinutes":37,"referenceFlightSpeedMps":10,"conditions":"Standard battery; manufacturer no-wind reference. Manufacturer reference, not survey endurance."},
    "DJI Matrice 4E":{"url":"https://enterprise.dji.com/matrice-4-series/specs","checkedDate":"2026-12-01","nominalWh":99.5,"referenceFlightMinutes":49,"referenceHoverMinutes":42,"referenceFlightSpeedMps":9,"conditions":"Standard propellers, no payload; not low-noise propellers. Manufacturer reference, not survey endurance."},
    "DJI Air 3":SOURCE,
    "DJI Air 3S":{"url":"https://www.dji.com/air-3s/specs","checkedDate":"2026-12-01",
        "nominalWh":62.5,"referenceFlightMinutes":45,"referenceHoverMinutes":41,
        "referenceFlightSpeedMps":9,"conditions":"Manufacturer windless sea-level test, obstacle avoidance Brake, Photo mode, until depletion; not survey endurance."},
    **{aircraft:{"url":"https://www.dji.com/support/product/mavic-3","checkedDate":"2026-12-01",
        "nominalWh":77,"referenceFlightMinutes":46,"referenceHoverMinutes":40,
        "referenceFlightSpeedMps":9,"conditions":"Manufacturer windless sea-level test, APAS and AirSense off, no video recording, 100 to 0 percent; not survey endurance."}
       for aircraft in ("DJI Mavic 3","DJI Mavic 3 Cine")}
}
LIMIT_PCT=60.0
# Deliberately explicit, uncalibrated engineering scenario parameters.
DEFAULT={"capacityFactor":0.85,"basePowerFactor":1.25,"windPowerFactor":0.35,
    "climbSpeedMps":2.0,"descentSpeedMps":1.5,"climbPowerFactor":1.5,
    "descentPowerFactor":1.0,"turnExtraSeconds":3.0,"takeoffLandingHoverSeconds":40.0}

def finite(v):
    return type(v) in (float,int) and math.isfinite(v)

def screen_sortie(sortie, assumptions=None):
    m=sortie["mission"];t=sortie["terrain"]
    source=AIRCRAFT_REFERENCES.get(m.get("aircraft"))
    if m.get("simulationOnly") is not True or source is None:
        return {"status":"unsupported_aircraft_or_mode","scenarioOnly":True,"batteryEstimatePct":None,"flightApproved":False}
    if m["settings"]["batteryLimitPct"]!=60:
        raise ValueError("BATTERY_LIMIT_MUST_REMAIN_60")
    a=dict(DEFAULT)
    if assumptions is not None:
        if set(assumptions)-set(a):raise ValueError("UNKNOWN_SCENARIO_PARAMETER")
        a.update(assumptions)
    for k,v in a.items():
        if not finite(v) or v<0:raise ValueError("INVALID_SCENARIO_PARAMETER:"+k)
    if not 0<a["capacityFactor"]<=1 or min(a["basePowerFactor"],a["climbPowerFactor"],a["descentPowerFactor"],a["climbSpeedMps"],a["descentSpeedMps"])<=0:
        raise ValueError("INVALID_SCENARIO_FACTOR")
    capacity=source["nominalWh"]*a["capacityFactor"]
    hover=source["nominalWh"]/(source["referenceHoverMinutes"]/60)
    # No implication that this is a physical upper bound.
    base=hover*a["basePowerFactor"]
    rows={k:{"durationS":0.0,"energyWh":0.0} for k in ("takeoff","entry","survey","turn","return","landing")}
    def add(key,seconds,power):
        if not finite(seconds) or seconds<0 or not finite(power) or power<0:raise ValueError("INVALID_ENERGY_SEGMENT")
        rows[key]["durationS"]+=seconds;rows[key]["energyWh"]+=seconds*power/3600
    def horizontal(key,distance,speed,bearing,weather):
        w=weather["values"];gust=max(w["wind_speed_10m"],w["wind_gusts_10m"])
        direction=math.radians((w["wind_direction_10m"]+180-bearing)%360)
        demand=math.hypot(speed-gust*math.cos(direction),gust*math.sin(direction))
        # Scenario penalty only: no measured motor curve or real wind power guarantee.
        power=base*(1+a["windPowerFactor"]*(demand/source["referenceFlightSpeedMps"])**2)
        add(key,distance/speed,power)
    pts=m["waypoints"];home=m["home"];vertices=t["vertices"];weather=t["weather"]
    if len(pts)!=len(vertices) or len(m["routeSegments"])!=len(pts)-1:raise ValueError("INVALID_ROUTE_ALIGNMENT")
    speed=m["settings"]["speedMps"]
    if not finite(speed) or speed<=0:raise ValueError("INVALID_SPEED")
    home_z=t["homeTerrainM"];first_z=vertices[0]["modelAbsoluteAltitudeM"];last_z=vertices[-1]["modelAbsoluteAltitudeM"]
    # Horizontal direct entry/return are not obstacle-aware; all vertical movement charged separately.
    def vertical(key,delta):
        add(key,abs(delta)/(a["climbSpeedMps"] if delta>=0 else a["descentSpeedMps"]),
            base*(a["climbPowerFactor"] if delta>=0 else a["descentPowerFactor"]))
    add("takeoff",a["takeoffLandingHoverSeconds"]/2,base);vertical("takeoff",first_z-home_z)
    for key,p,q in (("entry",home,pts[0]),("return",pts[-1],home)):
        bearing,_,distance=G.inv(p["lng"],p["lat"],q["lng"],q["lat"])
        horizontal(key,distance,speed,bearing,weather)
    for i,seg in enumerate(m["routeSegments"]):
        p,q=pts[i:i+2]
        bearing,_,distance=G.inv(p["lng"],p["lat"],q["lng"],q["lat"])
        key="survey" if seg["type"]=="survey_straight" else "turn"
        v=seg.get("speedMps",q["speedMps"])
        if not finite(v) or v<=0:raise ValueError("INVALID_SEGMENT_SPEED")
        horizontal(key,distance,v,bearing,weather)
        vertical(key,vertices[i+1]["modelAbsoluteAltitudeM"]-vertices[i]["modelAbsoluteAltitudeM"])
        if key=="turn":add("turn",a["turnExtraSeconds"],base)
    vertical("landing",home_z-last_z);add("landing",a["takeoffLandingHoverSeconds"]/2,base)
    total=sum(v["energyWh"] for v in rows.values());duration=sum(v["durationS"] for v in rows.values())
    pct=100*total/capacity
    return {"status":"scenario_within_limit" if pct<=LIMIT_PCT else "scenario_exceeds_limit",
        "scenarioOnly":True,"scenarioConsumptionPct":round(pct,5),"scenarioEnergyWh":round(total,5),
        "scenarioCapacityWh":round(capacity,5),"scenarioDurationS":round(duration,3),
        "limitPct":LIMIT_PCT,"limitVerified":False,"batteryEstimatePct":None,"flightApproved":False,
        "sections":{k:{f:round(x,6) for f,x in v.items()} for k,v in rows.items()},
        "assumptions":a,"manufacturerReference":source,
        "limitations":["Uncalibrated power, usable capacity, climb/descent and turn assumptions; not a physical upper bound.",
            "Archived wind screening at 10m; actual RTH path, ascent/descent sequence, gust dynamics, temperature, battery aging and BMS are unverified.",
            "All estimates are hypothetical energy-budget scenarios; no real 60% battery guarantee."]}

def screen_plan(plan, assumptions=None):
    if plan.get("simulationOnly") is not True or plan.get("flightApproved") is not False:
        raise ValueError("SIMULATION_ONLY_REQUIRED")
    if plan.get("batteryEstimatePct") is not None:raise ValueError("UNCALIBRATED_BATTERY_MUST_REMAIN_NULL")
    results=[screen_sortie(s,assumptions) for s in plan["missions"]]
    return {"schema":"tsd.forest.battery-scenario/1","scenarioOnly":True,"limitPct":60,"limitVerified":False,
        "batteryEstimatePct":None,"flightApproved":False,"sorties":results,
        "scenarioWithinLimitCount":sum(r["status"]=="scenario_within_limit" for r in results),
        "scenarioExceedsLimitCount":sum(r["status"]=="scenario_exceeds_limit" for r in results),
        "unsupportedCount":sum(r["status"]=="unsupported_aircraft_or_mode" for r in results)}
