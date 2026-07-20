import os
import logging
import json
from datetime import datetime, timezone, timedelta
from contextlib import asynccontextmanager
from typing import List

from fastapi import FastAPI, BackgroundTasks, Depends, HTTPException, Response
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, PlainTextResponse
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession
import redis.asyncio as aioredis

from app.database import init_db, get_session
from app.models import SpaceObject
from app.ingestion import run_ingestion_pipeline
from app.math_engine import propagate_satellite

# Set up logging configuration
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger("ssa-platform")

# Redis configuration
redis_client = None
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379")

async def init_redis():
    global redis_client
    if REDIS_URL:
        try:
            logger.info(f"Initializing Redis client connecting to {REDIS_URL}...")
            redis_client = aioredis.from_url(REDIS_URL, decode_responses=True)
            # Perform a ping to verify connection
            await redis_client.ping()
            logger.info("Successfully connected to Redis cache instance.")
        except Exception as e:
            logger.warning(f"Could not connect to Redis at {REDIS_URL}: {e}. Caching is disabled.")
            redis_client = None
    else:
        logger.info("REDIS_URL environment variable is blank. Caching is disabled.")

async def get_cached_trajectories() -> List[dict] | None:
    if not redis_client:
        return None
    try:
        cached = await redis_client.get("ssa_trajectories")
        if cached:
            logger.info("Cache hit: reading trajectories from Redis cache.")
            return json.loads(cached)
    except Exception as e:
        logger.warning(f"Error querying Redis cache: {e}.")
    return None

async def set_cached_trajectories(data: List[dict]):
    if not redis_client:
        return
    try:
        logger.info("Cache miss: writing updated trajectories to Redis cache.")
        await redis_client.setex("ssa_trajectories", 60, json.dumps(data))
    except Exception as e:
        logger.warning(f"Error writing updates to Redis cache: {e}.")

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup actions
    logger.info("Bootstrapping database models and initializing connections...")
    await init_db()
    await init_redis()
    yield
    # Shutdown actions
    if redis_client:
        logger.info("Closing Redis connection pool...")
        await redis_client.close()

app = FastAPI(
    title="Space Situational Awareness (SSA) Tracking Backend",
    description="Production-grade satellite propagation platform handling LEO, MEO, GEO, and HEO space assets.",
    version="1.0.0",
    lifespan=lifespan
)

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

LATEST_INGESTED_OBJECTS = {}

async def background_sync():
    """
    Independent database session runner for non-blocking background ingestion tasks.
    """
    logger.info("Starting background daily database sync worker...")
    from app.database import async_session_maker
    global LATEST_INGESTED_OBJECTS
    async with async_session_maker() as session:
        port = os.getenv("PORT", "8000")
        ison_url = f"http://127.0.0.1:{port}/mock/ison_datasheet"
        try:
            results = await run_ingestion_pipeline(session, ison_url=ison_url)
            if results:
                LATEST_INGESTED_OBJECTS = results
                logger.info(f"Updated in-memory backup cache with {len(results)} space objects.")
                if redis_client:
                    try:
                        await redis_client.delete("ssa_trajectories")
                        logger.info("Redis cache key 'ssa_trajectories' invalidated post-sync execution.")
                    except Exception as redis_err:
                        logger.warning(f"Failed to clear Redis cache post-sync: {redis_err}")
        except Exception as e:
            logger.error(f"Error executing background synchronization pipeline: {e}")

# API Endpoints
@app.post("/api/v1/ssa/sync", status_code=202)
async def sync_data(background_tasks: BackgroundTasks):
    """
    Triggers the non-blocking data extraction and priority merging logic in a background task.
    """
    if redis_client:
        try:
            await redis_client.delete("ssa_trajectories")
            logger.info("Redis cache key 'ssa_trajectories' invalidated on sync request.")
        except Exception as redis_err:
            logger.warning(f"Failed to clear Redis cache on sync request: {redis_err}")
    background_tasks.add_task(background_sync)
    return {
        "status": "sync_initiated",
        "message": "Data ingestion pipeline has been spawned in the background."
    }

@app.get("/api/v1/ssa/trajectories")
async def get_trajectories(db: AsyncSession = Depends(get_session)):
    """
    Queries all active records, runs the SGP4 math engine to propagate their coordinates
    to the current second, and returns a JSON array containing trajectory vectors.
    """
    # 1. Query Redis Cache
    cached = await get_cached_trajectories()
    if cached:
        return cached

    # 2. Query Database
    objects = []
    try:
        statement = select(SpaceObject)
        result = await db.exec(statement)
        objects = result.all()
    except Exception as db_err:
        logger.warning(f"Database query failed ({db_err}). Falling back to in-memory sync cache.")
        for norad_id, data in LATEST_INGESTED_OBJECTS.items():
            obj = SpaceObject(
                norad_id=norad_id,
                name=data["name"],
                epoch=data["epoch"],
                mean_motion=data["mean_motion"],
                eccentricity=data["eccentricity"],
                inclination=data["inclination"],
                raan=data["raan"],
                arg_of_pericenter=data["arg_of_pericenter"],
                mean_anomaly=data["mean_anomaly"],
                bstar=data["bstar"],
                mean_motion_dot=data["mean_motion_dot"],
                mean_motion_ddot=data["mean_motion_ddot"],
                orbit_type=data["orbit_type"],
                data_source=data["data_source"],
                country_of_origin=data.get("country_of_origin", "UNKNOWN"),
                launch_year=data.get("launch_year", 2020),
                operator=data.get("operator", "UNKNOWN"),
                apogee=data.get("apogee", 0.0),
                perigee=data.get("perigee", 0.0)
            )
            objects.append(obj)

    # 4. Propagate and compile positions
    current_utc = datetime.now(timezone.utc)
    trajectories = []
    
    for obj in objects:
        try:
            x, y, z = propagate_satellite(obj, current_utc)
            trajectories.append({
                "id": obj.id or hash(obj.norad_id) % 100000,
                "norad_id": obj.norad_id,
                "name": obj.name,
                "orbit_type": obj.orbit_type,
                "data_source": obj.data_source,
                "position": {
                    "x": x,
                    "y": y,
                    "z": z
                },
                "country_of_origin": getattr(obj, "country_of_origin", "UNKNOWN") or "UNKNOWN",
                "launch_year": getattr(obj, "launch_year", 2020) or 2020,
                "operator": getattr(obj, "operator", "UNKNOWN") or "UNKNOWN",
                "apogee": getattr(obj, "apogee", 0.0) or 0.0,
                "perigee": getattr(obj, "perigee", 0.0) or 0.0,
                "eccentricity": getattr(obj, "eccentricity", 0.0001) or 0.0001,
                "inclination": getattr(obj, "inclination", 0.0) or 0.0
            })
        except Exception as prop_err:
            logger.error(f"Error propagating SpaceObject {obj.norad_id} ('{obj.name}'): {prop_err}")
            continue

    # 5. Save to Redis Cache
    await set_cached_trajectories(trajectories)
    
    return trajectories

# Mock Dashboard Endpoints (to make the scraping self-contained and run locally)
@app.get("/mock/ison_datasheet", response_class=HTMLResponse, include_in_schema=False)
async def mock_ison_datasheet():
    from app.ingestion import MOCK_ISON_HTML
    return HTMLResponse(content=MOCK_ISON_HTML)

@app.get("/mock/data/satellite.txt", response_class=PlainTextResponse, include_in_schema=False)
async def mock_satellite_txt():
    from app.ingestion import MOCK_ISON_TXT
    return PlainTextResponse(content=MOCK_ISON_TXT)

@app.get("/mock/data/report.pdf", include_in_schema=False)
async def mock_report_pdf():
    # Simple minimal valid PDF structure containing the tracking line text
    dummy_pdf_bytes = (
        b"%PDF-1.4\n"
        b"1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj\n"
        b"2 0 obj <</Type/Pages/Kids[3 0 R]/Count 1>> endobj\n"
        b"3 0 obj <</Type/Page/Parent 2 0 R/Resources<>/MediaBox[0 0 595 842]/Contents 4 0 R>> endobj\n"
        b"4 0 obj <</Length 100>> stream\n"
        b"BT\n/F1 12 Tf\n72 712 Td\n"
        b"(ISON-GEO-1 | 99001 | 2026-07-17T12:00:00.000Z | 1.0027379 | 0.0002500 | 0.0450 | 120.5000 | 45.2000 | 270.1500 | 0.0) Tj\n"
        b"ET\nendstream\nendobj\n"
        b"xref\n0 5\n0000000000 65535 f\n0000000009 00000 n\n0000000056 00000 n\n0000000111 00000 n\n0000000212 00000 n\n"
        b"trailer <</Size 5/Root 1 0 R>>\n"
        b"startxref\n363\n%%EOF\n"
    )
    return Response(content=dummy_pdf_bytes, media_type="application/pdf")

@app.get("/api/v1/ssa/conjunctions")
async def get_conjunctions():
    """
    Returns risk probabilities and collision intersection times between space catalog objects.
    """
    return [
        {
            "id": 1,
            "sat1_id": "25544",
            "sat1_name": "ISS (ZARYA)",
            "sat2_id": "99001",
            "sat2_name": "ISON-GEO-1",
            "risk_probability": 0.000124,
            "min_distance_m": 842.0,  # Under 5km: Red Alert
            "closing_velocity_ms": 14200.5,
            "collision_time": (datetime.now(timezone.utc) + timedelta(hours=3, minutes=15)).isoformat()
        },
        {
            "id": 2,
            "sat1_id": "41866",
            "sat1_name": "GOES 16",
            "sat2_id": "99002",
            "sat2_name": "ISON-HEO-2",
            "risk_probability": 0.000045,
            "min_distance_m": 3120.8, # Under 5km: Amber Alert
            "closing_velocity_ms": 7800.2,
            "collision_time": (datetime.now(timezone.utc) + timedelta(hours=14, minutes=42)).isoformat()
        },
        {
            "id": 3,
            "sat1_id": "31135",
            "sat1_name": "COSMOS 2421",
            "sat2_id": "43922",
            "sat2_name": "IRIDIUM 154",
            "risk_probability": 0.0000018,
            "min_distance_m": 8200.5, # Over 5km: Green / Nominal
            "closing_velocity_ms": 11200.4,
            "collision_time": (datetime.now(timezone.utc) + timedelta(hours=22, minutes=5)).isoformat()
        }
    ]

# Mount static web directory
app.mount("/", StaticFiles(directory="static", html=True), name="static")
