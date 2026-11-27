"""IvoirCiv data pipeline: reconciles public data onto a 10 km hex grid of Côte d'Ivoire.
Outputs compact JSON consumed by the web app (site/data/*.json)."""
import json, csv, math, collections, unicodedata, os, re
import numpy as np
import shapely.geometry as G
from shapely.ops import unary_union
from shapely.prepared import prep
from shapely.strtree import STRtree
import netCDF4

RAW = '/home/claude/raw'
DAT = '/home/claude/data'
OUT = '/home/claude/ivoirciv/data'
os.makedirs(OUT, exist_ok=True)

def norm(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    s = re.sub(r"^(region|district autonome|district) (de la |du |des |de l'|de |d')?", '', s)
    s = s.replace("la me", "me").replace("'", '').replace('-', ' ').replace('  ', ' ').strip()
    return s

def fix(s):
    try: return s.encode('latin-1').decode('utf-8')
    except Exception: return s

ALIAS = {"district autonome dabidjan": "abidjan", "dabidjan": "abidjan", "autonome dabidjan": "abidjan",
         "district autonome de yamoussoukro": "yamoussoukro", "gbokle": "gbokle", "san pedro": "san pedro",
         "nzi": "nzi", "n zi": "nzi", "grands ponts": "grands ponts", "agneby tiassa": "agneby tiassa"}
def key(s):
    k = norm(s)
    k = k.replace("dabidjan", "abidjan").replace("autonome ", "")
    return ALIAS.get(k, k)

# ---------- projection & hexes ----------
LAT0 = 7.5
KX = 111.32 * math.cos(math.radians(LAT0)); KY = 110.57
def proj(lon, lat): return lon * KX, lat * KY
def unproj(x, y): return x / KX, y / KY
SP = 10.0                     # center spacing (km), pointy-top hex
R = SP / math.sqrt(3)         # circumradius
def hex_center(q, r): return SP * (q + r / 2), 1.5 * R * r

# ---------- boundaries ----------
adm0 = unary_union([G.shape(f['geometry']) for f in json.load(open(f'{RAW}/CIV_ADM0.geojson'))['features']])
adm2 = json.load(open(f'{RAW}/CIV_ADM2.geojson'))['features']
adm3 = json.load(open(f'{RAW}/CIV_ADM3.geojson'))['features']
regions_geo = [(key(f['properties']['shapeName']), G.shape(f['geometry'])) for f in adm2]
sp_geo = [(fix(f['properties']['shapeName']), G.shape(f['geometry'])) for f in adm3]
land_p = prep(adm0)
closed = adm0.buffer(0.07).buffer(-0.07)
closed_p = prep(closed)
ne = json.load(open(f'{RAW}/ne/ne_10m_admin_0_countries.geojson'))['features']
nbrs = [(f['properties']['NAME_FR'] or f['properties']['NAME'], G.shape(f['geometry'])) for f in ne
        if f['properties']['ADM0_A3'] in ('LBR', 'GIN', 'MLI', 'BFA', 'GHA')]
lakes = [G.shape(f['geometry']) for f in json.load(open(f'{RAW}/ne/ne_10m_lakes.geojson'))['features']]
lakes = [l for l in lakes if l.intersects(G.box(-8.8, 4.2, -2.3, 10.9))]
lakes_u = prep(unary_union(lakes))

# ---------- topography ----------
ds = netCDF4.Dataset(f'{RAW}/topo10.nc')
tlon = ds['longitude'][:]; tlat = ds['latitude'][:]; topo = ds['topography'][:].astype(float)
def elev(lon, lat):
    i = np.interp(lat, tlat, np.arange(len(tlat))); j = np.interp(lon, tlon, np.arange(len(tlon)))
    i0, j0 = int(i), int(j); di, dj = i - i0, j - j0
    z = topo[i0:i0 + 2, j0:j0 + 2]
    return float(z[0, 0] * (1 - di) * (1 - dj) + z[1, 0] * di * (1 - dj) + z[0, 1] * (1 - di) * dj + z[1, 1] * di * dj)

# ---------- RDS localities & climate ----------
loc = list(csv.DictReader(open(f'{RAW}/rds/localites.csv')))
locd = {l['code']: l for l in loc}
def agg(path, cols, y0, y1):
    acc = collections.defaultdict(lambda: collections.defaultdict(list))
    for r in csv.DictReader(open(path)):
        y = int(r['annee'])
        if y0 <= y <= y1:
            for c in cols:
                if r[c] != '': acc[r['localite']][c].append(float(r[c]))
    return {k: {c: (sum(v) / len(v)) for c, v in d.items()} for k, d in acc.items()}
era = agg(f'{RAW}/rds/era5/mensuel_1991_2025.csv', ['t2m', 'precipitation', 'rh2m'], 1991, 2020)
nasa = agg(f'{RAW}/rds/nasa-power/mensuel_1991_2025.csv', ['ghi', 'vent_10m'], 1991, 2020)
cams = agg(f'{RAW}/rds/cams-eac4/mensuel_2003_2025.csv', ['pm2_5'], 2015, 2024)
# trend: rain 2011-2025 vs 1991-2005
era_a = agg(f'{RAW}/rds/era5/mensuel_1991_2025.csv', ['precipitation', 't2m'], 1991, 2005)
era_b = agg(f'{RAW}/rds/era5/mensuel_1991_2025.csv', ['precipitation', 't2m'], 2011, 2025)
clim_pts = []
for l in loc:
    c = l['code']
    if c in era and c in nasa:
        clim_pts.append(dict(lon=float(l['longitude']), lat=float(l['latitude']),
            rain=era[c]['precipitation'] * 365.25, temp=era[c]['t2m'], rh=era[c]['rh2m'],
            ghi=nasa[c]['ghi'], wind=nasa[c]['vent_10m'], pm25=cams.get(c, {}).get('pm2_5'),
            dt=era_b[c]['t2m'] - era_a[c]['t2m'], drain=(era_b[c]['precipitation'] / era_a[c]['precipitation'] - 1) * 100))
CP = np.array([proj(p['lon'], p['lat']) for p in clim_pts])
def idw(x, y, field, p=2, k=6):
    d = np.hypot(CP[:, 0] - x, CP[:, 1] - y) + 1.0
    idx = np.argsort(d)[:k]
    vals = np.array([clim_pts[i][field] if clim_pts[i][field] is not None else np.nan for i in idx])
    w = 1 / d[idx] ** p; m = ~np.isnan(vals)
    return float((vals[m] * w[m]).sum() / w[m].sum())

# ---------- region profiles ----------
CAPS = {'agneby tiassa': 'Agboville', 'bafing': 'Touba', 'bagoue': 'Boundiali', 'belier': 'Toumodi', 'bere': 'Mankono', 'bounkani': 'Bouna',
 'cavally': 'Guiglo', 'folon': 'Minignan', 'gbeke': 'Bouaké', 'gbokle': 'Sassandra', 'goh': 'Gagnoa', 'gontougo': 'Bondoukou',
 'grands ponts': 'Dabou', 'guemon': 'Duékoué', 'hambol': 'Katiola', 'haut sassandra': 'Daloa', 'iffou': 'Daoukro',
 'indenie djuablin': 'Abengourou', 'kabadougou': 'Odienné', 'me': 'Adzopé', 'loh djiboua': 'Divo', 'marahoue': 'Bouaflé',
 'moronou': 'Bongouanou', 'nzi': 'Dimbokro', 'nawa': 'Soubré', 'poro': 'Korhogo', 'san pedro': 'San-Pédro', 'sud comoe': 'Aboisso',
 'tchologo': 'Ferkessédougou', 'tonkpi': 'Man', 'worodougou': 'Séguéla', 'abidjan': 'Abidjan', 'yamoussoukro': 'Yamoussoukro'}
prof = {key(json.loads(l)['region']): json.loads(l) for l in open(f'{DAT}/regions_profiles.jsonl')}
pov = json.load(open(f'{DAT}/poverty.json'))
pov18 = {key(k): v for k, v in pov['2018'].items()}; pov21 = {key(k): v for k, v in pov['2021'].items()}
rds_reg = {key(l['nom']): l for l in loc if l['niveau'] == 'region'}
rds_reg['abidjan'] = locd['civ_dep_abidjan']
rds_reg['yamoussoukro'] = [l for l in loc if l['nom'] == 'Yamoussoukro'][0]
REG_KEYS = [k for k, _ in regions_geo]
missing = [k for k in REG_KEYS if k not in prof or k not in pov18 or k not in rds_reg]
print('region keys', len(REG_KEYS), 'missing:', missing)

REG_NAME = {}
for k in REG_KEYS:
    nm = prof[k]['region']
    nm = re.sub(r"^(Région (de la |du |des |de l['’]|de )?|District Autonome (de |d['’]))", '', nm).strip()
    REG_NAME[k] = {'abidjan': 'Abidjan', 'yamoussoukro': 'Yamoussoukro', 'mé': 'La Mé'}.get(k, nm)
REG_NAME['me'] = 'La Mé'; REG_NAME['folon'] = 'Folon'; REG_NAME['gbokle'] = 'Gbôklê'
DISTRICT = {}
for f in json.load(open(f'{RAW}/CIV_ADM1.geojson'))['features']:
    s = G.shape(f['geometry'])
    for k, g in regions_geo:
        if s.contains(g.representative_point()): DISTRICT[k] = f['properties']['shapeName'].replace('Valle Du', 'Vallée du').replace(' Du ', ' du ').replace(' De ', ' de ').replace("D'Abidjan", "d'Abidjan").replace('Comoe', 'Comoé').replace('Denguele', 'Denguélé').replace('Sassandra-Marahoue', 'Sassandra-Marahoué').replace('Goh-Djiboua', 'Gôh-Djiboua')

# ---------- build hex grid ----------
x0, y0 = proj(-8.95, 4.05); x1, y1 = proj(-2.15, 11.0)
rmin = int(math.floor(y0 / (1.5 * R))); rmax = int(math.ceil(y1 / (1.5 * R)))
reg_tree = STRtree([g for _, g in regions_geo]); sp_tree = STRtree([g for _, g in sp_geo])
hexes = []
for r in range(rmin, rmax + 1):
    qa = int(math.floor(x0 / SP - r / 2)) - 1; qb = int(math.ceil(x1 / SP - r / 2)) + 1
    for q in range(qa, qb + 1):
        cx, cy = hex_center(q, r); lon, lat = unproj(cx, cy)
        if not (-8.95 <= lon <= -2.15 and 4.05 <= lat <= 11.0): continue
        pt = G.Point(lon, lat)
        h = dict(q=q, r=r, lon=round(lon, 4), lat=round(lat, 4))
        if land_p.contains(pt):
            ri = [i for i in reg_tree.query(pt) if regions_geo[i][1].contains(pt)]
            if not ri:
                ri = [min(range(len(regions_geo)), key=lambda i: regions_geo[i][1].distance(pt))]
            h['reg'] = regions_geo[ri[0]][0]
            si = [i for i in sp_tree.query(pt) if sp_geo[i][1].contains(pt)]
            h['sp'] = sp_geo[si[0]][0] if si else ''
            h['t'] = 'lake' if lakes_u.contains(pt) else 'land'
        elif closed_p.contains(pt):
            h['t'] = 'lagoon'
        else:
            nb = [n for n, g in nbrs if g.contains(pt)]
            if nb: h['t'] = 'foreign'; h['country'] = nb[0]
            else: h['t'] = 'ocean'
        hexes.append(h)
H = {(h['q'], h['r']): h for h in hexes}
DIRS = [(1, 0), (1, -1), (0, -1), (-1, 0), (-1, 1), (0, 1)]
def nbs(h): return [H.get((h['q'] + a, h['r'] + b)) for a, b in DIRS]
# keep only ocean within 4 rings of land; drop far foreign
landset = [h for h in hexes if h['t'] in ('land', 'lake', 'lagoon')]
dist = {}
frontier = [(h['q'], h['r']) for h in landset]
for k in frontier: dist[k] = 0
for d in range(1, 5):
    nf = []
    for k in frontier:
        for a, b in DIRS:
            kk = (k[0] + a, k[1] + b)
            if kk in H and kk not in dist: dist[kk] = d; nf.append(kk)
    frontier = nf
hexes = [h for h in hexes if (h['q'], h['r']) in dist]
H = {(h['q'], h['r']): h for h in hexes}
print('hexes', len(hexes), collections.Counter(h['t'] for h in hexes))

# ---------- per-hex physical ----------
for h in hexes:
    h['elev'] = round(elev(h['lon'], h['lat']))
    if h['t'] in ('land', 'lake', 'lagoon', 'foreign'):
        x, y = proj(h['lon'], h['lat'])
        for f in ('rain', 'temp', 'ghi', 'pm25', 'rh', 'wind', 'dt', 'drain'):
            h[f] = round(idw(x, y, f), 2)
for h in hexes:
    if h['t'] == 'land':
        h['coast'] = any(n is not None and n['t'] in ('ocean',) for n in nbs(h))
        h['lagoonside'] = any(n is not None and n['t'] == 'lagoon' for n in nbs(h))
        ne_ = [n['elev'] for n in nbs(h) if n is not None]
        relief = h['elev'] - min(ne_) if ne_ else 0
        h['_relief'] = relief
landh = [h for h in hexes if h['t'] == 'land']
south = sorted(h['rain'] for h in landh if h['lat'] < 7.6)
RF = float(np.quantile(south, 0.45)); RM = float(np.quantile([h['rain'] for h in landh], 0.45))
print('biome thresholds', RF, RM)
for h in landh:
    rain = h['rain']; lat = h['lat']
    if lat < 7.6 and rain >= RF: biome = 'foret'
    elif lat < 8.4 and rain >= RM: biome = 'mosaique'
    elif lat >= 9.3: biome = 'soudan'
    else: biome = 'savane'
    h['biome'] = biome
    h['relief'] = 'montagne' if h['elev'] >= 500 else ('colline' if h['elev'] >= 340 or h['_relief'] >= 90 else 'plaine')
    del h['_relief']

# ---------- rivers, roads, rail ----------
bbox = G.box(-8.9, 4.1, -2.2, 10.95)
def lines(path, filt=lambda p: True, simplify=0.01):
    out = []
    for f in json.load(open(path))['features']:
        if not filt(f['properties']): continue
        g = G.shape(f['geometry'])
        if not g.intersects(bbox): continue
        g = g.intersection(bbox).simplify(simplify)
        geoms = getattr(g, 'geoms', [g])
        for s in geoms:
            if s.geom_type == 'LineString' and len(s.coords) > 1:
                out.append(dict(p=[[round(a, 3), round(b, 3)] for a, b in s.coords], n=f['properties'].get('name') or f['properties'].get('NAME') or '',
                                s=f['properties'].get('scalerank', 5)))
    return out
rivers = lines(f'{RAW}/ne/ne_10m_rivers_lake_centerlines.geojson')
roads = lines(f'{RAW}/ne/ne_10m_roads.geojson', simplify=0.02)
roads = [dict(r, t='') for r in roads]
rail = lines(f'{RAW}/ne/ne_10m_railroads.geojson')
coast = []
for g in getattr(adm0, 'geoms', [adm0]):
    coast.append([[round(a, 3), round(b, 3)] for a, b in g.simplify(0.01).exterior.coords])
reg_outlines = {k: [[[round(a, 3), round(b, 3)] for a, b in p.exterior.coords] for p in getattr(g.simplify(0.015), 'geoms', [g.simplify(0.015)])] for k, g in regions_geo}
# river hexes
riv_hex = set()
for rv in rivers:
    pts = rv['p']
    for i in range(len(pts) - 1):
        (a, b), (c, d) = pts[i], pts[i + 1]
        n = max(2, int(math.hypot((c - a) * KX, (d - b) * KY) / 3))
        for t in range(n + 1):
            lo, la = a + (c - a) * t / n, b + (d - b) * t / n
            x, y = proj(lo, la)
            rr = round(y / (1.5 * R)); qq = round(x / SP - rr / 2)
            best = min([(qq + dq, rr + dr) for dq in (-1, 0, 1) for dr in (-1, 0, 1)],
                       key=lambda k: math.hypot(hex_center(*k)[0] - x, hex_center(*k)[1] - y))
            riv_hex.add(best)
for h in hexes:
    if h['t'] == 'land' and (h['q'], h['r']) in riv_hex: h['river'] = True
road_hex = set()
for rd in roads + rail:
    pts = rd['p']
    for i in range(len(pts) - 1):
        (a, b), (c, d) = pts[i], pts[i + 1]
        n = max(2, int(math.hypot((c - a) * KX, (d - b) * KY) / 3))
        for t in range(n + 1):
            x, y = proj(a + (c - a) * t / n, b + (d - b) * t / n)
            rr = round(y / (1.5 * R)); qq = round(x / SP - rr / 2)
            best = min([(qq + dq, rr + dr) for dq in (-1, 0, 1) for dr in (-1, 0, 1)],
                       key=lambda k: math.hypot(hex_center(*k)[0] - x, hex_center(*k)[1] - y))
            road_hex.add(best)
for h in hexes:
    if h['t'] == 'land' and (h['q'], h['r']) in road_hex: h['road'] = True

# ---------- assets ----------
A = json.load(open(f'{DAT}/assets.json'))
air = [r for r in csv.DictReader(open(f'{RAW}/airports.csv')) if r['iso_country'] == 'CI' and r['type'] in ('large_airport', 'medium_airport', 'small_airport')]
airports = [dict(name=a['name'], lat=float(a['latitude_deg']), lon=float(a['longitude_deg']), kind=a['type'].split('_')[0]) for a in air]
def hex_of(lon, lat):
    x, y = proj(lon, lat)
    rr = round(y / (1.5 * R)); qq = round(x / SP - rr / 2)
    cands = [(qq + dq, rr + dr) for dq in (-1, 0, 1) for dr in (-1, 0, 1) if (qq + dq, rr + dr) in H]
    return min(cands, key=lambda k: math.hypot(hex_center(*k)[0] - x, hex_center(*k)[1] - y)) if cands else None
def land_hex_of(lon, lat):
    k = hex_of(lon, lat)
    if k and H[k]['t'] == 'land': return k
    x, y = proj(lon, lat)
    best = min((h for h in hexes if h['t'] == 'land'), key=lambda h: math.hypot(proj(h['lon'], h['lat'])[0] - x, proj(h['lon'], h['lat'])[1] - y))
    return (best['q'], best['r'])
assets = []
for p in A['power']: assets.append(dict(cat='power', **p))
for m in A['mines']: assets.append(dict(cat='mine', **m))
for u in A['universities']: assets.append(dict(cat='uni', **u))
for p in A['parks']: assets.append(dict(cat='park', **p))
for p in A['ports']: assets.append(dict(cat='port', **p))
for c in A['chu']: assets.append(dict(cat='chu', **c))
for a in airports: assets.append(dict(cat='airport', **a))
for a in assets:
    k = hex_of(a['lon'], a['lat'])
    a['hex'] = list(k) if k else None
    if k: a['reg'] = H[k].get('reg')
wonders = A['wonders']
for w in wonders:
    k = land_hex_of(w['lon'], w['lat']); w['hex'] = list(k); H[k]['wonder'] = w['name']

# ---------- population (dasymetric) ----------
deps = [l for l in loc if l['niveau'] == 'departement']
for d in deps:
    d['_xy'] = proj(float(d['longitude']), float(d['latitude']))
    d['_reg'] = key(d['region']) if d['region'] else ('abidjan' if 'Abidjan' in d['nom'] else 'yamoussoukro')
land = [h for h in hexes if h['t'] == 'land']
byreg = collections.defaultdict(list)
for h in land: byreg[h['reg']].append(h)
for k, hs in byreg.items():
    ds_ = [d for d in deps if d['_reg'] == k] or [rds_reg[k]]
    for h in hs:
        x, y = proj(h['lon'], h['lat'])
        h['dep'] = min(ds_, key=lambda d: math.hypot(d['_xy'][0] - x, d['_xy'][1] - y) if '_xy' in d else 0)['nom']
gm = json.load(open(f'{RAW}/geomelon/package/data.json'))['cities']
towns = [c for c in gm if c.get('population') and c.get('latitude') and c['population'] >= 8000]
bydep = collections.defaultdict(list)
for h in land: bydep[(h['reg'], h['dep'])].append(h)
dep_pop = {(d['_reg'], d['nom']): int(d['population_2021']) for d in deps}
for k in REG_KEYS:  # regions without department rows (fallback)
    if not any(kk[0] == k for kk in dep_pop): dep_pop[(k, rds_reg[k]['nom'])] = int(rds_reg[k]['population_2021'])
# scale department totals to region RGPH totals
for k in REG_KEYS:
    tot = sum(v for kk, v in dep_pop.items() if kk[0] == k); target = int(rds_reg[k]['population_2021'])
    for kk in list(dep_pop):
        if kk[0] == k and tot: dep_pop[kk] = dep_pop[kk] * target / tot
town_at = collections.defaultdict(float)
for t in towns:
    kq = hex_of(t['longitude'], t['latitude'])
    if kq and H[kq]['t'] == 'land': town_at[kq] = max(town_at[kq], t['population'])
for kk, hs in bydep.items():
    P = dep_pop.get(kk)
    if P is None:
        P = 0
    urb = sum(town_at.get((h['q'], h['r']), 0) for h in hs)
    cap = 0.92 if kk[0] == 'abidjan' else 0.6
    if urb > cap * P: f = cap * P / urb
    else: f = 1.0
    urb2 = urb * f; rural = P - urb2
    for h in hs:
        h['pop'] = int(town_at.get((h['q'], h['r']), 0) * f + rural / len(hs))
# Abidjan: spread by commune populations already (geomelon includes communes)
print('total pop', sum(h.get('pop', 0) for h in land))

# ---------- yields ----------
FOOD = ['Igname', 'Manioc', 'Banane plantain', 'Maïs', 'Riz', 'Mil', 'Sorgho', 'Arachide', 'Taro', 'Patate']
PRICE = {'Cacao': 2800, 'Café': 1700, 'Anacarde': 425}  # FCFA/kg, prix bord champ officiels
reg_stats = {}
for k in REG_KEYS:
    p = prof[k]; c = p['crops_tonnes_latest']; hs = byreg[k]
    g = lambda n: (c.get(n) or [0])[0] or 0
    food = sum(g(n) for n in FOOD)
    cash = sum(g(n) * PRICE[n] for n in PRICE) / 1e6  # millions FCFA... t*FCFA/kg*1000/1e9 -> Md FCFA
    cash_md = sum(g(n) * 1000 * PRICE[n] for n in PRICE) / 1e9
    pop = int(rds_reg[k]['population_2021'])
    area = sum(1 for _ in hs) * (SP * SP * math.sqrt(3) / 2)
    geo_area = [g2 for kk, g2 in regions_geo if kk == k][0]
    lv = p.get('livestock') or {}
    reg_stats[k] = dict(
        key=k, name=REG_NAME[k], district=DISTRICT.get(k, ''), pop=pop, hexes=len(hs),
        area=p.get('area_km2'), households=p.get('households2021'),
        poverty=pov21.get(k, pov18.get(k)), poverty_year=2021 if k in pov21 else 2018, poverty18=pov18.get(k),
        food_t=food, cash_md=round(cash_md, 1),
        cacao=g('Cacao'), hevea=g('Hévéa'), anacarde=g('Anacarde'), coton=g('Coton'), riz=g('Riz'), igname=g('Igname'),
        manioc=g('Manioc'), cafe=g('Café'), palmier=g('Palmier à huile'), mais=g('Maïs'), plantain=g('Banane plantain'),
        bovins=lv.get('bovins'), volailles=lv.get('volailles'),
        primary_schools=p.get('primary_schools'), secondary=p.get('secondary_establishments'),
        compl1=p.get('completion_cycle1_pct'), compl2=p.get('completion_cycle2_pct'), ger=p.get('primary_GER_pct'),
        espc=p.get('ESPC'), hospitals=(p.get('general_hospitals') or 0) + (p.get('CHR') or 0) + (p.get('CHU') or 0),
        chu=p.get('CHU') or 0, private_health=p.get('private_health'), pharmacies=p.get('pharmacies_total'),
        banks=p.get('banks'), microfinance=p.get('microfinance'), mobile=p.get('mobile_pop_coverage_pct_latest'),
        ind_zones=p.get('industrial_zones'),
        mines_text=p.get('mines_text') or '', energy_text=p.get('energy_text') or '', tourism_text=p.get('tourism_text') or '',
        industry_text=p.get('industry_text') or '', capital=CAPS.get(k, REG_NAME[k]),
    )
    s = reg_stats[k]
    s['density'] = round(pop / (geo_area.area * KX * KY), 1)
    s['espc_10k'] = round(s['espc'] / pop * 1e4, 2) if s['espc'] else None
    s['banks_100k'] = round((s['banks'] or 0) / pop * 1e5, 2)
    s['schools_10k'] = round((s['primary_schools'] or 0) / pop * 1e4, 2) if s['primary_schools'] else None
    s['mw'] = sum(a['mw'] for a in assets if a['cat'] == 'power' and a.get('reg') == k and not a.get('planned'))
    s['n_mines'] = sum(1 for a in assets if a['cat'] == 'mine' and a.get('reg') == k)
    s['n_uni'] = sum(1 for a in assets if a['cat'] == 'uni' and a.get('reg') == k)
    hh = [h for h in hs]
    s['rain'] = round(np.mean([h['rain'] for h in hh])); s['temp'] = round(float(np.mean([h['temp'] for h in hh])), 1)
    s['ghi'] = round(float(np.mean([h['ghi'] for h in hh])), 2); s['pm25'] = round(float(np.mean([h['pm25'] for h in hh])), 1)
    s['dt'] = round(float(np.mean([h['dt'] for h in hh])), 2); s['drain'] = round(float(np.mean([h['drain'] for h in hh])), 1)
    s['elev_max'] = max(h['elev'] for h in hh); s['elev_mean'] = round(float(np.mean([h['elev'] for h in hh])))

for k, hs in byreg.items():
    s = reg_stats[k]; n = len(hs)
    rural = [h for h in hs]
    for h in hs:
        h['food'] = s['food_t'] / n
        h['gold'] = s['cash_md'] / n + 0.0
        h['sci'] = ((s['primary_schools'] or 0) + 5 * (s['secondary'] or 0)) * (h['pop'] / s['pop'])
        h['faith'] = 0
# production (hammers): power MW, mines, industrial zones, ports
for a in assets:
    if not a.get('hex'): continue
    h = H[tuple(a['hex'])]
    if h['t'] != 'land':
        kk = land_hex_of(a['lon'], a['lat']); h = H[kk]
    if a['cat'] == 'power' and not a.get('planned'): h['prod'] = h.get('prod', 0) + a['mw'] / 25
    if a['cat'] == 'mine': h['prod'] = h.get('prod', 0) + (12 if a['kind'] == 'or' else 6)
    if a['cat'] == 'port': h['prod'] = h.get('prod', 0) + 30; h['gold'] = h.get('gold', 0) + 400
    if a['cat'] == 'uni': h['sci'] = h.get('sci', 0) + 3000 / a['rank']
    if a['cat'] == 'park': h['culture'] = h.get('culture', 0) + (20 if a['unesco'] else 8)
for w in wonders:
    h = H[tuple(w['hex'])]; h['culture'] = h.get('culture', 0) + 15
for k, hs in byreg.items():
    s = reg_stats[k]; top = max(hs, key=lambda h: h['pop'])
    top['prod'] = top.get('prod', 0) + 6 * (s['ind_zones'] or 0) + (40 if k == 'abidjan' else 0)
    top['gold'] = top.get('gold', 0) + 8 * (s['banks'] or 0)
    for h in hs: h['prod'] = h.get('prod', 0) + h['pop'] / 60000

# Civ yields 0..6 using quantiles across land hexes
def quant(vals, x):
    return int(np.searchsorted(vals, x, side='right'))
for f, name in (('food', 'yF'), ('prod', 'yP'), ('gold', 'yG'), ('sci', 'yS'), ('culture', 'yC')):
    v = np.array(sorted(h.get(f, 0) for h in land if h.get(f, 0) > 0))
    qs = np.quantile(v, [0.2, 0.45, 0.7, 0.88, 0.97]) if len(v) else []
    for h in land:
        x = h.get(f, 0)
        h[name] = 0 if x <= 0 else 1 + quant(qs, x)
# features
for h in land:
    feats = []
    if h['biome'] == 'foret': feats.append('forêt')
    if h.get('river'): feats.append('fleuve')
    if h['relief'] != 'plaine': feats.append(h['relief'])
    h['feat'] = feats

# ---------- cities (department capitals + towns) ----------
CROP_TITLE = {'cacao': 'Capitale du cacao', 'anacarde': "Capitale de l'anacarde", 'coton': 'Capitale du coton',
              'hevea': "Capitale de l'hévéa", 'riz': 'Grenier à riz', 'igname': "Capitale de l'igname",
              'cafe': 'Capitale du café', 'palmier': "Capitale de l'huile de palme", 'plantain': 'Capitale de la banane plantain',
              'bovins': "Capitale de l'élevage"}
title_reg = {}
for c, t in CROP_TITLE.items():
    best = max(REG_KEYS, key=lambda k: reg_stats[k][c] or 0); title_reg.setdefault(best, []).append(t)
cities = []
for d in deps:
    k = d['_reg']; s = reg_stats[k]
    lon, lat = float(d['longitude']), float(d['latitude'])
    hk = land_hex_of(lon, lat)
    is_cap = s['capital'] == d['nom']
    town = max([t for t in towns if abs(t['latitude'] - lat) < 0.15 and abs(t['longitude'] - lon) < 0.15 and norm(t['name'])[:5] == norm(d['nom'])[:5]] or [None],
               key=lambda t: t['population'] if t else 0)
    x, y = proj(lon, lat)
    near = lambda cat, km: [a for a in assets if a['cat'] == cat and math.hypot(proj(a['lon'], a['lat'])[0] - x, proj(a['lon'], a['lat'])[1] - y) <= km]
    dist_ = []
    if near('uni', 15): dist_.append(('Campus', near('uni', 15)[0]['name']))
    if near('port', 15): dist_.append(('Port', near('port', 15)[0]['name']))
    if near('chu', 15): dist_.append(('Pôle hospitalier', 'CHU'))
    if is_cap and (s['banks'] or 0) >= 8: dist_.append(('Centre financier', f"{s['banks']} banques dans la région"))
    if is_cap and s['ind_zones']: dist_.append(('Zone industrielle', s['industry_text'][:90]))
    pw = near('power', 45)
    if pw: dist_.append(('Centrale', ', '.join(f"{a['name']} ({a['mw']:g} MW)" for a in pw[:3])))
    mn = near('mine', 45)
    if mn: dist_.append(('Mine', ', '.join(f"{a['name']} ({a['kind']})" for a in mn[:3])))
    if s['cacao'] >= 100000: dist_.append(('Plantations de cacao', f"{s['cacao']:,} t dans la région".replace(',', ' ')))
    if s['hevea'] >= 90000: dist_.append(("Hévéaculture", f"{s['hevea']:,} t".replace(',', ' ')))
    if s['anacarde'] >= 60000: dist_.append(('Vergers d’anacarde', f"{s['anacarde']:,} t".replace(',', ' ')))
    if s['coton'] >= 30000: dist_.append(('Champs de coton', f"{s['coton']:,} t".replace(',', ' ')))
    if s['riz'] >= 150000: dist_.append(('Rizières', f"{s['riz']:,} t".replace(',', ' ')))
    if (s['bovins'] or 0) >= 100000: dist_.append(('Ranch', f"{s['bovins']:,} bovins".replace(',', ' ')))
    pk = near('park', 40)
    if pk: dist_.append(('Réserve naturelle', pk[0]['name']))
    wd = [w for w in wonders if math.hypot(proj(w['lon'], w['lat'])[0] - x, proj(w['lon'], w['lat'])[1] - y) <= 30]
    ap = [a for a in near('airport', 15) if a['kind'] in ('large', 'medium')]
    if ap: dist_.append(('Aéroport', ap[0]['name']))
    titles = title_reg.get(k, []) if is_cap else []
    hx = H[hk]
    cities.append(dict(name=d['nom'], reg=k, region=s['name'], district=s['district'], lat=lat, lon=lon, hex=list(hk),
        pop_dep=int(dep_pop.get((k, d['nom']), int(d['population_2021']))), pop_town=town['population'] if town else None,
        capital=is_cap, natcap=d['nom'] in ('Yamoussoukro',), econcap=d['nom'] == 'Abidjan',
        districts=dist_, titles=titles, wonders=[w['name'] for w in wd],
        rain=hx['rain'], temp=hx['temp'],
        ghi=hx['ghi'], pm25=hx['pm25'], elev=hx['elev'], biome=hx['biome']))
for c in cities:
    H[tuple(c['hex'])]['city'] = c['name']
print('cities', len(cities))

# ---------- departments table (Explorer) ----------
dep_rows = []
for d in deps:
    c = d['code']
    if c not in era: continue
    dep_rows.append(dict(name=d['nom'], region=reg_stats[d['_reg']]['name'], reg=d['_reg'], pop=int(d['population_2021']),
        rain=round(era[c]['precipitation'] * 365.25), temp=round(era[c]['t2m'], 2), ghi=round(nasa[c]['ghi'], 2),
        pm25=round(cams[c]['pm2_5'], 1) if c in cams else None, rh=round(era[c]['rh2m'], 1), wind=round(nasa[c]['vent_10m'], 2),
        dt=round(era_b[c]['t2m'] - era_a[c]['t2m'], 2), drain=round((era_b[c]['precipitation'] / era_a[c]['precipitation'] - 1) * 100, 1),
        lat=float(d['latitude']), lon=float(d['longitude'])))

# ---------- write ----------
FIELDS = ['q', 'r', 't', 'reg', 'sp', 'dep', 'elev', 'rain', 'temp', 'ghi', 'pm25', 'rh', 'wind', 'dt', 'drain', 'biome', 'relief',
          'coast', 'river', 'road', 'pop', 'yF', 'yP', 'yG', 'yS', 'yC', 'city', 'wonder', 'country', 'lagoonside', 'feat']
cols = {f: [h.get(f) for h in hexes] for f in FIELDS}
json.dump(dict(fields=FIELDS, cols=cols), open(f'{OUT}/hexes.json', 'w'), ensure_ascii=False, separators=(',', ':'))
json.dump(dict(regions=reg_stats, outlines=reg_outlines), open(f'{OUT}/regions.json', 'w'), ensure_ascii=False, separators=(',', ':'))
json.dump(cities, open(f'{OUT}/cities.json', 'w'), ensure_ascii=False, separators=(',', ':'))
json.dump(dict(assets=assets, wonders=wonders), open(f'{OUT}/assets.json', 'w'), ensure_ascii=False, separators=(',', ':'))
json.dump(dict(rivers=rivers, roads=roads, rail=rail, coast=coast), open(f'{OUT}/lines.json', 'w'), ensure_ascii=False, separators=(',', ':'))
json.dump(dep_rows, open(f'{OUT}/departements.json', 'w'), ensure_ascii=False, separators=(',', ':'))
json.dump(dict(sp=SP, lat0=LAT0, kx=KX, ky=KY, R=R, national=dict(pop=sum(s['pop'] for s in reg_stats.values()),
    poverty2021=37.5, poverty2018=39.4)), open(f'{OUT}/meta.json', 'w'))
for f in os.listdir(OUT): print(f, os.path.getsize(f'{OUT}/{f}') // 1024, 'KB')
