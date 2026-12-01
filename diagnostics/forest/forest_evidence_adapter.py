"""Offline DEM/weather evidence adapter for TSD simulation only; no flight approval."""
import csv, hashlib, io, json, math, zipfile
from datetime import datetime, timedelta, timezone
from PIL import Image
from pyproj import Transformer

EXPECTED_SHA = '89469a00f528920d3d7d02fe21b82f80cc1a01cceeb1f9bcde8757b607b1d903'
sha = lambda b: hashlib.sha256(b).hexdigest()

def vertical_reference_review(provenance=None):
    """Report evidence limits, never infer a vertical datum from tile encoding or horizontal CRS."""
    provenance=provenance if isinstance(provenance,dict) else {}
    keys=("verticalDatum","verticalCRS","verticalCrs","verticalReference","geoidModel","elevationDatum")
    declarations={k:provenance[k] for k in keys if isinstance(provenance.get(k),str) and provenance[k].strip()}
    return {"demVerticalReferenceDeclarations":declarations,
        "verticalReferenceStatus":"declared_unverified" if declarations else "unknown",
        "horizontalTransformIsNotVerticalConversion":True,
        "demVerticalDatumVerified":False,"geoidTransformationVerified":False,
        "controllerTakeoffDatumVerified":False,
        "sameDemRelativeArithmeticOnly":True,
        "absoluteWpmlAltitudeConversionAllowed":False,"flightApproved":False}

class Evidence:
    def __init__(self, archive, expected_sha):
        with open(archive, 'rb') as f:
            raw = f.read()
        if sha(raw) != expected_sha:
            raise ValueError('ARCHIVE_HASH_MISMATCH')
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            self.dem = json.loads(z.read('dem-provenance.json'))
            self.wx = json.loads(z.read('weather-provenance.json'))
            if self.dem['format'] != 'Terrarium' or self.dem['zoom'] != 13:
                raise ValueError('UNSUPPORTED_DEM')
            self.tiles = {}
            for t in self.dem['tiles']:
                b = z.read(t['file'])
                if sha(b) != t['sha256']:
                    raise ValueError('TILE_HASH_MISMATCH')
                zoom,x,y = map(int, t['file'].split('/')[-1].removesuffix('.png').split('-'))
                im = Image.open(io.BytesIO(b))
                if zoom != self.dem['zoom'] or im.size != (256,256) or im.format != 'PNG':
                    raise ValueError('INVALID_TILE')
                if (x,y) in self.tiles:
                    raise ValueError('DUPLICATE_TILE')
                self.tiles[x,y] = im.convert('RGBA')
            b = z.read('weather-raw.json')
            if sha(b) != self.wx['sha256']:
                raise ValueError('WEATHER_HASH_MISMATCH')
            self.weather = json.loads(b)
            self.rows = list(csv.DictReader(io.StringIO(z.read('dem-screen.csv').decode('utf-8'))))
        self.transform = Transformer.from_crs('EPSG:4326','EPSG:3857',always_xy=True)
        self.n = 256 * 2**self.dem['zoom']
        self.received = datetime.fromisoformat(self.wx['retrievedAt'])
        h = self.weather['hourly']
        u = self.weather['hourly_units']
        fields = {'temperature_2m':'°C','wind_speed_10m':'m/s','wind_gusts_10m':'m/s','wind_direction_10m':'°','precipitation':'mm','visibility':'m'}
        if len(h['time']) != self.wx['hours'] or len(set(h['time'])) != len(h['time']):
            raise ValueError('INVALID_WEATHER_TIMES')
        for k,unit in fields.items():
            if u[k] != unit or len(h[k]) != len(h['time']) or any(type(v) not in (int,float) or not math.isfinite(v) for v in h[k]):
                raise ValueError('INVALID_WEATHER_VALUES:'+k)
        offset = timezone(timedelta(seconds=self.weather['utc_offset_seconds']))
        self.times = [datetime.fromisoformat(t).replace(tzinfo=offset) for t in h['time']]
        if any(b-a != timedelta(hours=1) for a,b in zip(self.times,self.times[1:])):
            raise ValueError('WEATHER_TIME_GAP')
        self.fields = fields

    def _pixel_elevation(self, px, py):
        if not (0 <= px < self.n and 0 <= py < self.n):
            raise ValueError('DEM_OUTSIDE_ARCHIVE')
        tile = self.tiles.get((px//256,py//256))
        if tile is None:
            raise ValueError('DEM_OUTSIDE_ARCHIVE')
        r,g,b,a = tile.getpixel((px%256,py%256))
        h = r*256+g+b/256-32768
        if a != 255 or not -500 <= h <= 9000:
            raise ValueError('INVALID_DEM_PIXEL')
        return h

    def _pixel_position(self, lat, lng):
        if not all(type(v) in (float,int) and math.isfinite(v) for v in (lat,lng)) or not -85 < lat < 85 or not -180 < lng < 180:
            raise ValueError('INVALID_COORDINATE')
        x,y = self.transform.transform(lng,lat)
        half = math.pi*6378137
        return x,y,half

    def elevation_nearest(self, lat, lng):
        """Legacy containing-pixel lookup retained for exact source-grid audit."""
        x,y,half = self._pixel_position(lat,lng)
        px,py = math.floor((x+half)/(2*half)*self.n), math.floor((half-y)/(2*half)*self.n)
        return self._pixel_elevation(px,py)

    def elevation(self, lat, lng):
        """Bilinear Terrarium sampling; interpolation does not increase native DEM resolution."""
        x,y,half = self._pixel_position(lat,lng)
        u = (x+half)/(2*half)*self.n - 0.5
        v = (half-y)/(2*half)*self.n - 0.5
        x0,y0 = math.floor(u),math.floor(v)
        dx,dy = u-x0,v-y0
        z00 = self._pixel_elevation(x0,y0)
        z10 = self._pixel_elevation(x0+1,y0)
        z01 = self._pixel_elevation(x0,y0+1)
        z11 = self._pixel_elevation(x0+1,y0+1)
        return (z00*(1-dx)*(1-dy) + z10*dx*(1-dy) +
                z01*(1-dx)*dy + z11*dx*dy)

    def weather_at(self, timestamp, as_of, max_age_hours=6):
        if any(t.tzinfo is None for t in (timestamp,as_of)) or not 0 < max_age_hours <= 24:
            raise ValueError('INVALID_TIME_POLICY')
        age = (as_of-self.received).total_seconds()/3600
        if age < 0:
            raise ValueError('SNAPSHOT_FROM_FUTURE')
        matches = [i for i,t in enumerate(self.times) if t<=timestamp<t+timedelta(hours=1)]
        if len(matches)!=1:
            raise ValueError('WEATHER_OUTSIDE_FORECAST')
        i=matches[0]
        return {'kind':'archived_model_forecast','retrievedAt':self.received.isoformat(),'forecastHour':self.times[i].isoformat(),'ageHours':age,'freshnessPolicyHours':max_age_hours,'freshness': 'within_review_policy' if age<=max_age_hours else 'stale_replay_only','gridLat':self.weather['latitude'],'gridLng':self.weather['longitude'],'values':{k:self.weather['hourly'][k][i] for k in self.fields},'flightApproved':False}

    def audit(self):
        keys=set(); errors=[]; elevations=[]
        for r in self.rows:
            k=(float(r['east_m']),float(r['north_m']))
            if k in keys: raise ValueError('DUPLICATE_GRID_ROW')
            keys.add(k)
            actual=self.elevation_nearest(float(r['latitude']),float(r['longitude']))
            elevations.append(actual)
            if actual != float(r['elevation_m']): errors.append(k)
        if len(keys)!=self.dem['sampleCount'] or errors:
            raise ValueError('GRID_AUDIT_FAILED')
        return {'samples':len(keys),'mismatches':len(errors),'tiles':len(self.tiles),'minM':min(elevations),'maxM':max(elevations),'forecastHours':len(self.times),'demSourceAcquisitionDate':'unknown','verticalReferenceReview':vertical_reference_review(self.dem),'flightApproved':False}

if __name__=='__main__':
    import argparse
    p=argparse.ArgumentParser();p.add_argument('archive');p.add_argument('--as-of',required=True);p.add_argument('--sha',default=EXPECTED_SHA)
    args=p.parse_args(); e=Evidence(args.archive,args.sha); t=datetime.fromisoformat(args.as_of)
    print(json.dumps({'audit':e.audit(),'weather':e.weather_at(t,t)},ensure_ascii=False,indent=2))
