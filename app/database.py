import os
from sqlmodel import SQLModel
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.orm import sessionmaker
from sqlmodel.ext.asyncio.session import AsyncSession

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql+asyncpg://postgres:postgres@localhost:5432/ssa")

# Translate production PostgreSQL schema to asyncpg compat if necessary
if DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = DATABASE_URL.replace("postgresql://", "postgresql+asyncpg://", 1)
elif DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql+asyncpg://", 1)

# Enforce strict postgresql+asyncpg dialect policy, unless executing in testing environment
if os.getenv("TESTING") != "true" and not DATABASE_URL.startswith("postgresql+asyncpg://"):
    DATABASE_URL = "postgresql+asyncpg://postgres:postgres@localhost:5432/ssa"

# Setup logging helper
import logging
logger = logging.getLogger("ssa-platform")

engine = create_async_engine(
    DATABASE_URL, 
    echo=False, 
    future=True,
    pool_size=20,
    max_overflow=10,
    pool_pre_ping=True,
    pool_recycle=1800
)

DATABASE_ONLINE = True

async_session_maker = sessionmaker(
    engine, class_=AsyncSession, expire_on_commit=False
)

async def init_db():
    global DATABASE_ONLINE
    try:
        async with engine.begin() as conn:
            # Ensure models are loaded in SQLModel metadata registry before creation
            from app.models import SpaceObject
            await conn.run_sync(SQLModel.metadata.create_all)
        DATABASE_ONLINE = True
        logger.info("PostgreSQL database tables initialized successfully.")
    except Exception as e:
        DATABASE_ONLINE = False
        logger.error(f"PostgreSQL connection error: Could not bootstrap database schemas. "
                     f"Ensure PostgreSQL is online at {DATABASE_URL.split('@')[-1]}. Error: {e}")

async def get_session() -> AsyncSession:
    async with async_session_maker() as session:
        yield session

def is_db_online():
    global DATABASE_ONLINE
    return DATABASE_ONLINE
