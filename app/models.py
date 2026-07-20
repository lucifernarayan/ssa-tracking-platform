from datetime import datetime, timezone
from typing import Optional
from sqlmodel import Field, SQLModel

class SpaceObject(SQLModel, table=True):
    __tablename__ = "space_objects"

    id: Optional[int] = Field(default=None, primary_key=True)
    norad_id: str = Field(index=True, unique=True)
    name: str
    epoch: datetime = Field(description="UTC Epoch time")
    mean_motion: float = Field(description="Mean motion in revolutions per day")
    eccentricity: float = Field(description="Orbital eccentricity")
    inclination: float = Field(description="Inclination in degrees")
    raan: float = Field(description="Right Ascension of Ascending Node in degrees")
    arg_of_pericenter: float = Field(description="Argument of Pericenter in degrees")
    mean_anomaly: float = Field(description="Mean anomaly in degrees")
    bstar: float = Field(default=0.0, description="BSTAR drag term")
    mean_motion_dot: float = Field(default=0.0, description="First time derivative of mean motion")
    mean_motion_ddot: float = Field(default=0.0, description="Second time derivative of mean motion")
    orbit_type: str = Field(description="LEO, MEO, GEO, or HEO")
    data_source: str = Field(description="Data tracking source, either CelesTrak or ISON")
    country_of_origin: Optional[str] = Field(default="UNKNOWN", description="Country of origin")
    launch_year: Optional[int] = Field(default=2020, description="Year of launch")
    operator: Optional[str] = Field(default="UNKNOWN", description="Operator agency profile")
    apogee: Optional[float] = Field(default=0.0, description="Apogee altitude in km")
    perigee: Optional[float] = Field(default=0.0, description="Perigee altitude in km")
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
