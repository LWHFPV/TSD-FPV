"""Simulation-only overlap screening for parallel survey rows, never flight approval."""
import math
from pyproj import Geod
G = Geod(ellps='WGS84')


def review_overlap(mission, terrain, rows, canopy_m=0):
    if mission.get('schema') != 'tsd.survey.simulation/1' or mission.get('simulationOnly') is not True or terrain.get('simulationOnly') is not True:
        raise ValueError('SIMULATION_ONLY_REQUIRED')
    pts=mission['waypoints']; s=mission['settings']; vertices=terrain['vertices']
    if not 2<=len(pts)<=200 or len(vertices)!=len(pts) or terrain['waypointCount']!=len(pts):
        raise ValueError('VERTEX_COUNT_MISMATCH')
    if not math.isfinite(canopy_m) or canopy_m<0: raise ValueError('INVALID_CANOPY')
    if s['altitudeMode']!='takeoff' or s['photoMP']!=12 or s['photoIntervalS']!=2 or s['gimbalPitchDeg']!=-90:
        raise ValueError('UNSUPPORTED_PROFILE')
    targets=[s['frontOverlapPct'],s['sideOverlapPct']]
    if any(type(t) not in (int,float) or not math.isfinite(t) or not 0<=t<=95 for t in targets): raise ValueError('INVALID_TARGET')
    if not rows or len(rows)<2: raise ValueError('MULTIPLE_ROWS_REQUIRED')
    expected=1; groups=[]
    for r in rows:
        a,b=r['firstIndex'],r['lastIndex']
        if type(a)!=int or type(b)!=int or a!=expected or not a<b<=len(pts): raise ValueError('INVALID_ROW_PARTITION')
        groups.append(list(range(a-1,b)));expected=b+1
    if expected!=len(pts)+1: raise ValueError('INVALID_ROW_PARTITION')
    origin=pts[0]
    def xy(p):
        az,_,d=G.inv(origin['lng'],origin['lat'],p['lng'],p['lat'])
        return d*math.sin(math.radians(az)),d*math.cos(math.radians(az))
    pos=[xy(p) for p in pts]
    if any(not all(map(math.isfinite,p)) or math.hypot(*p)>1500 for p in pos): raise ValueError('INVALID_LOCAL_GEOMETRY')
    x,y=pos[groups[0][-1]]; norm=math.hypot(x,y)
    if norm<0.01: raise ValueError('DEGENERATE_ROW')
    u=(x/norm,y/norm); v=(-u[1],u[0])
    projected=[(a*u[0]+b*u[1],a*v[0]+b*v[1]) for a,b in pos]
    for g in groups:
        along=[projected[i][0] for i in g]; across=[projected[i][1] for i in g]
        if max(across)-min(across)>0.1: raise ValueError('NON_PARALLEL_ROW_UNSUPPORTED')
        diffs=[b-a for a,b in zip(along,along[1:])]
        if not all(abs(d)>0.01 and d*diffs[0]>0 for d in diffs): raise ValueError('INVALID_ROW_DIRECTION')
    dimensions=[]
    for i,(p,z) in enumerate(zip(pts,vertices)):
        if p['index']!=i+1 or z['index']!=i+1 or p['action']!='photo': raise ValueError('INVALID_PHOTO_SEQUENCE')
        expected_agl=terrain['homeTerrainM']+p['heightM']-z['terrainM']
        if not math.isfinite(z['modelAGLM']) or abs(z['modelAGLM']-expected_agl)>1e-6: raise ValueError('AGL_MISMATCH')
        h=z['modelAGLM']-canopy_m
        diag=2*max(0,h)*math.tan(math.radians(82/2))
        dimensions.append((diag*0.6,diag*0.8)) # along, across; existing V16 model
    def interval_overlap(a,b,axis):
        wa,wb=dimensions[a][axis],dimensions[b][axis]
        if min(wa,wb)<=0:return 0.0
        x,y=projected[a][axis],projected[b][axis]
        intersection=max(0,min(x+wa/2,y+wb/2)-max(x-wa/2,y-wb/2))
        return 100*intersection/max(wa,wb)
    front=[interval_overlap(a,b,0) for g in groups for a,b in zip(g,g[1:])]
    side=[]
    for a,b in zip(groups,groups[1:]):
        # bidirectional nearest along-track stations; conservative 1-D overlap proxy
        for src,dst in ((a,b),(b,a)):
            for i in src:
                j=min(dst,key=lambda j:abs(projected[i][0]-projected[j][0]))
                side.append(interval_overlap(i,j,1) if interval_overlap(i,j,0)>0 else 0.0)
    return {'simulationOnly':True,'canopyAssumptionM':canopy_m,'cameraModel':'V16 82-degree diagonal, 4:3, nadir; local flat surface approximation','photoCount':len(pts),'frontPairs':len(front),'sideComparisons':len(side),'frontMinPct':min(front),'sideMinPct':min(side),'frontBelowTarget':sum(x+1e-8<targets[0] for x in front),'sideBelowTarget':sum(x+1e-8<targets[1] for x in side),'nonpositiveSurfaceHeightCount':sum(min(d)<=0 for d in dimensions),'frontTargetPct':targets[0],'sideTargetPct':targets[1],'coverageVerified':False,'clearanceVerified':False,'batteryEstimatePct':None,'flightApproved':False,'limitations':['1-D pairwise overlap proxy, not full 2-D image coverage','DEM and assumed canopy are not a surveyed surface','Parallel rows only; actual shutter, attitude, turns and optical distortion unverified']}
