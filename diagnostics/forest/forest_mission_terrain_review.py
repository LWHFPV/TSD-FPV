"""Offline simulator-only terrain audit of common TSD mission data. Not a flight planner."""
import math
from datetime import datetime
from pyproj import Geod
from forest_evidence_adapter import Evidence, EXPECTED_SHA

G = Geod(ellps='WGS84')

def review(mission, evidence, timestamp, as_of):
    if mission.get('schema') != 'tsd.survey.simulation/1' or mission.get('simulationOnly') is not True:
        raise ValueError('SIMULATION_ONLY_REQUIRED')
    pts=mission['waypoints']; home=mission['home']; s=mission['settings']
    if not 2 <= len(pts) <= 200 or any(p['index']!=i+1 for i,p in enumerate(pts)):
        raise ValueError('INVALID_WAYPOINT_SEQUENCE')
    if s['altitudeMode'] != 'takeoff':
        raise ValueError('AGL_MAPPING_NOT_IMPLEMENTED')
    if s['batteryLimitPct'] != 60: raise ValueError('INVALID_BATTERY_LIMIT')
    def z(p): return evidence.elevation(p['lat'],p['lng'])
    base=z(home)
    def profile(a,b):
        az,_,distance=G.inv(a['lng'],a['lat'],b['lng'],b['lat'])
        n=max(1,math.ceil(distance/10))
        if n>2000: raise ValueError('REVIEW_RANGE_EXCEEDED')
        heights=[]
        for i in range(n+1):
            lng,lat,_=G.fwd(a['lng'],a['lat'],az,distance*i/n)
            heights.append(evidence.elevation(lat,lng))
        return distance,heights
    def summary(legs):
        values=[]; length=0
        for a,b in legs:
            d,h=profile(a,b);length+=d;values.extend(h)
        return {'distanceM':round(length,3),'samples':len(values),'minTerrainM':min(values),'maxTerrainM':max(values),'terrainRangeM':max(values)-min(values),'minRelativeTerrainM':min(values)-base,'maxRelativeTerrainM':max(values)-base}
    # Transit and survey profiles are independent. No transit altitude is inferred.
    sections={'entry':summary([(home,pts[0])]),'survey':summary(zip(pts,pts[1:])),'return':summary([(pts[-1],home)])}
    # Vertex diagnostics only; no collision/coverage clearance is inferred.
    vertex=[]
    for p in pts:
        h=p['heightM']
        if not isinstance(h,(int,float)) or not math.isfinite(h): raise ValueError('INVALID_HEIGHT')
        ground=z(p)
        vertex.append({'index':p['index'],'terrainM':ground,'modelAGLM':base+h-ground})
    wx=evidence.weather_at(timestamp,as_of)
    return {'simulationOnly':True,'homeTerrainM':base,'waypointCount':len(pts),'sections':sections,'vertexAGLMinM':min(p['modelAGLM'] for p in vertex),'vertexAGLMaxM':max(p['modelAGLM'] for p in vertex),'vertices':vertex,'weather':wx,'batteryEstimatePct':None,'coverageVerified':False,'clearanceVerified':False,'flightApproved':False,'limitations':['10 m sampling is not DEM source resolution','No corridor width or obstacle survey','AGL only at vertices; transition altitudes not modeled','Archived weather is replay only when stale','No real flight export']}

if __name__=='__main__':
    import argparse,json
    p=argparse.ArgumentParser();p.add_argument('archive');p.add_argument('mission');p.add_argument('--as-of',required=True)
    a=p.parse_args();e=Evidence(a.archive,EXPECTED_SHA);t=datetime.fromisoformat(a.as_of)
    with open(a.mission,encoding='utf-8') as f: mission=json.load(f)
    print(json.dumps(review(mission,e,t,t),ensure_ascii=False,indent=2))
