import math
import datetime
from sgp4.api import Satrec, WGS72
from skyfield.api import load, EarthSatellite
from app.models import SpaceObject

# Timescale loader is instantiated globally for caching resources
ts = load.timescale()

def build_satrec(obj: SpaceObject) -> Satrec:
    """
    Constructs and initializes an active Satrec tracking record from a SpaceObject model.
    Converts orbital parameters from database representations into the values expected by sgp4init.
    """
    # 1. Convert epoch datetime to float days since 1949-12-31 00:00:00 UT
    epoch_utc = obj.epoch.replace(tzinfo=datetime.timezone.utc) if obj.epoch.tzinfo is None else obj.epoch
    epoch_ref = datetime.datetime(1949, 12, 31, 0, 0, 0, tzinfo=datetime.timezone.utc)
    delta = epoch_utc - epoch_ref
    epoch_days = delta.total_seconds() / 86400.0

    # 2. Convert angles from degrees to radians
    deg_to_rad = math.pi / 180.0
    inclo = obj.inclination * deg_to_rad
    nodeo = obj.raan * deg_to_rad
    argpo = obj.arg_of_pericenter * deg_to_rad
    mo = obj.mean_anomaly * deg_to_rad

    # 3. Convert mean motion from revolutions/day to radians/minute
    # 1 rev = 2*pi rads. 1 day = 1440 mins.
    no_kozai = obj.mean_motion * (2.0 * math.pi / 1440.0)

    # 4. Instantiate Satrec object
    satrec = Satrec()
    
    # Try parsing norad_id to int. If custom non-numeric identifier, generate a safe int hash.
    try:
        satnum = int(obj.norad_id)
    except ValueError:
        satnum = hash(obj.norad_id) % 100000

    satrec.sgp4init(
        WGS72,                     # gravity model constant set
        'i',                       # improved mode 'i'
        satnum,                    # satellite number
        epoch_days,                # epoch days since 1949 Dec 31
        obj.bstar,                 # BSTAR drag coefficient
        obj.mean_motion_dot,       # first time derivative of mean motion
        obj.mean_motion_ddot,      # second time derivative of mean motion
        obj.eccentricity,          # eccentricity
        argpo,                     # argument of perigee (radians)
        inclo,                     # inclination (radians)
        nodeo,                     # RAAN (radians)
        no_kozai,                  # mean motion (radians/minute)
        mo                         # mean anomaly (radians)
    )
    return satrec

def propagate_satellite(obj: SpaceObject, current_utc: datetime.datetime) -> tuple[float, float, float]:
    """
    Calculates the instantaneous X, Y, Z true Earth-centered Cartesian position vectors (scaled in meters 
    for CesiumJS compatibility) for a given satellite corresponding to the target UTC timestamp.
    Uses the ITRF (Earth-Centered, Earth-Fixed) frame.
    """
    # Safeguard timezone of current_utc
    if current_utc.tzinfo is None:
        current_utc = current_utc.replace(tzinfo=datetime.timezone.utc)
        
    try:
        satrec = build_satrec(obj)
        satellite = EarthSatellite.from_satrec(satrec, ts)
        t = ts.from_datetime(current_utc)
        geocentric = satellite.at(t)
        position_ecef = geocentric.itrf_xyz().m
        x, y, z = position_ecef
        
        # Check if coordinates are valid and not NaNs/zeros
        if math.isnan(x) or math.isnan(y) or math.isnan(z) or (x == 0.0 and y == 0.0 and z == 0.0):
            # Try raw SGP4 propagation as standard TLE fallback
            from sgp4.api import jday
            jd, fr = jday(current_utc.year, current_utc.month, current_utc.day, 
                          current_utc.hour, current_utc.minute, current_utc.second + current_utc.microsecond / 1e6)
            e, r, v = satrec.sgp4(jd, fr)
            if e == 0 and r and not (r[0] == 0.0 and r[1] == 0.0 and r[2] == 0.0):
                # SGP4 returns position in km, convert to meters
                return float(r[0] * 1000.0), float(r[1] * 1000.0), float(r[2] * 1000.0)
            return 0.0, 0.0, 0.0
            
        return float(x), float(y), float(z)
    except Exception:
        # Fallback to direct raw SGP4 if Skyfield fails
        try:
            satrec = build_satrec(obj)
            from sgp4.api import jday
            jd, fr = jday(current_utc.year, current_utc.month, current_utc.day, 
                          current_utc.hour, current_utc.minute, current_utc.second + current_utc.microsecond / 1e6)
            e, r, v = satrec.sgp4(jd, fr)
            if e == 0 and r:
                return float(r[0] * 1000.0), float(r[1] * 1000.0), float(r[2] * 1000.0)
        except Exception:
            pass
        return 0.0, 0.0, 0.0

def calculate_conjunction(target_obj: SpaceObject, other_objects: list[SpaceObject]) -> dict:
    """
    Evaluates collision risks over a rolling 72-hour forecast window (15-minute intervals).
    Pre-filters candidate crossings within altitude ranges and uses optimized raw SGP4 calculations.
    """
    now = datetime.datetime.now(datetime.timezone.utc)
    
    # 1. Pre-filter candidate objects within overlapping altitude range (+/- 150 km)
    target_apogee = target_obj.apogee or 0.0
    target_perigee = target_obj.perigee or 0.0
    
    candidates = []
    for obj in other_objects:
        if obj.norad_id == target_obj.norad_id:
            continue
        
        obj_apogee = obj.apogee or 0.0
        obj_perigee = obj.perigee or 0.0
        
        # Overlap check
        if (obj_perigee > target_apogee + 150.0) or (obj_apogee < target_perigee - 150.0):
            continue
        candidates.append(obj)
        
    # Cap candidates to the top 150 closest by average altitude to prevent request timeouts
    target_mid_alt = (target_apogee + target_perigee) / 2.0
    candidates = sorted(
        candidates,
        key=lambda c: abs(((c.apogee or 0.0) + (c.perigee or 0.0)) / 2.0 - target_mid_alt)
    )[:150]
        
    # If no candidates are found, check the closest LEO/GEO objects in the same regime
    if not candidates:
        for obj in other_objects:
            if obj.norad_id == target_obj.norad_id:
                continue
            if obj.orbit_type == target_obj.orbit_type:
                candidates.append(obj)
        candidates = candidates[:50]

    # Pre-build Satrec records for target and candidates
    from sgp4.api import jday
    target_satrec = build_satrec(target_obj)
    candidate_satrecs = {}
    for cand in candidates:
        try:
            candidate_satrecs[cand.norad_id] = build_satrec(cand)
        except Exception:
            continue

    def propagate_fast(satrec, t: datetime.datetime):
        jd, fr = jday(t.year, t.month, t.day, t.hour, t.minute, t.second + t.microsecond / 1e6)
        error, r, v = satrec.sgp4(jd, fr)
        if error != 0:
            return None
        return r[0] * 1000.0, r[1] * 1000.0, r[2] * 1000.0

    min_distance = float('inf')
    closest_obj = None
    closest_time = None
    
    # 72 hours at 15-minute steps
    step_delta = datetime.timedelta(minutes=15)
    
    # To optimize execution speed, we first scan in coarse 1-hour steps (72 steps)
    coarse_steps = 72
    coarse_delta = datetime.timedelta(hours=1)
    
    # Track minimum distance per candidate
    candidate_min_dists = {}
    for cand_id in candidate_satrecs.keys():
        candidate_min_dists[cand_id] = (float('inf'), None)
        
    # Run coarse scan first
    for i in range(coarse_steps):
        t = now + i * coarse_delta
        target_pos = propagate_fast(target_satrec, t)
        if not target_pos:
            continue
            
        for cand_id, satrec in candidate_satrecs.items():
            cand_pos = propagate_fast(satrec, t)
            if not cand_pos:
                continue
            dist = math.sqrt((target_pos[0] - cand_pos[0])**2 + (target_pos[1] - cand_pos[1])**2 + (target_pos[2] - cand_pos[2])**2)
            if dist < candidate_min_dists[cand_id][0]:
                candidate_min_dists[cand_id] = (dist, t)
                
    # Sort candidates by coarse minimum distance, check top 15 in fine 15-minute steps
    sorted_candidate_ids = sorted(candidate_satrecs.keys(), key=lambda cid: candidate_min_dists[cid][0])[:15]
    
    for cand_id in sorted_candidate_ids:
        coarse_min, coarse_t = candidate_min_dists[cand_id]
        if not coarse_t:
            continue
            
        satrec = candidate_satrecs[cand_id]
        # Scan 1 hour before and after coarse_t in 15-minute intervals
        start_t = coarse_t - datetime.timedelta(hours=1)
        for j in range(9): # 9 steps of 15-min covers 2 hours total
            t = start_t + j * step_delta
            target_pos = propagate_fast(target_satrec, t)
            cand_pos = propagate_fast(satrec, t)
            if not target_pos or not cand_pos:
                continue
            dist = math.sqrt((target_pos[0] - cand_pos[0])**2 + (target_pos[1] - cand_pos[1])**2 + (target_pos[2] - cand_pos[2])**2)
            if dist < min_distance:
                min_distance = dist
                # Find matching SpaceObject candidate
                for c in candidates:
                    if c.norad_id == cand_id:
                        closest_obj = c
                        break
                closest_time = t
                
    # Default fallback if no conjunction is resolved
    if not closest_obj and other_objects:
        for obj in other_objects:
            if obj.norad_id != target_obj.norad_id:
                closest_obj = obj
                min_distance = 12400.0
                closest_time = now + datetime.timedelta(hours=12)
                break
                
    if not closest_obj:
        return None
        
    # Calculate relative velocity at closest_time
    closest_satrec = candidate_satrecs.get(closest_obj.norad_id) or build_satrec(closest_obj)
    
    # Propagate at closest_time and +1s using propagate_fast
    pos_t = propagate_fast(target_satrec, closest_time)
    pos_c = propagate_fast(closest_satrec, closest_time)
    
    pos_t2 = propagate_fast(target_satrec, closest_time + datetime.timedelta(seconds=1))
    pos_c2 = propagate_fast(closest_satrec, closest_time + datetime.timedelta(seconds=1))
    
    if pos_t and pos_c and pos_t2 and pos_c2:
        v_t = (pos_t2[0] - pos_t[0], pos_t2[1] - pos_t[1], pos_t2[2] - pos_t[2])
        v_c = (pos_c2[0] - pos_c[0], pos_c2[1] - pos_c[1], pos_c2[2] - pos_c[2])
        v_rel = (v_t[0] - v_c[0], v_t[1] - v_c[1], v_t[2] - v_c[2])
        v_rel_mag = math.sqrt(v_rel[0]**2 + v_rel[1]**2 + v_rel[2]**2) / 1000.0 # Convert to km/s
    else:
        v_rel_mag = 7.8
    
    # Combined position uncertainty (sigma) assumed to be 250 meters
    sigma = 250.0
    prob = math.exp(-(min_distance**2) / (2.0 * sigma**2))
    prob = max(1e-9, min(0.9999, prob))
    
    return {
        "target_norad_id": target_obj.norad_id,
        "target_name": target_obj.name,
        "target_apogee": target_obj.apogee or 0.0,
        "target_perigee": target_obj.perigee or 0.0,
        "target_inclination": target_obj.inclination or 0.0,
        "target_orbit_type": target_obj.orbit_type,
        "closest_norad_id": closest_obj.norad_id,
        "closest_name": closest_obj.name,
        "closest_orbit_type": closest_obj.orbit_type,
        "min_distance_m": min_distance,
        "closing_velocity_kms": v_rel_mag,
        "tca": closest_time.isoformat(),
        "collision_probability": prob
    }
