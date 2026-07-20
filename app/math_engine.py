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
    satrec = build_satrec(obj)
    satellite = EarthSatellite.from_satrec(satrec, ts)
    
    # Propagate to target UTC time using Skyfield timescale representation
    t = ts.from_datetime(current_utc)
    geocentric = satellite.at(t)
    
    # Calculate ITRF (ECEF) coordinates in meters
    position_ecef = geocentric.itrf_xyz().m
    
    x, y, z = position_ecef
    
    # Graceful fallback in case of floating-point anomalies (NaNs) from boundary parameters
    if math.isnan(x) or math.isnan(y) or math.isnan(z):
        return 0.0, 0.0, 0.0
        
    return float(x), float(y), float(z)
