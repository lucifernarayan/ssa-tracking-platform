import asyncio
import datetime
import os
import sys

# Add the ssa-platform project directory to sys.path so we can import app modules directly
sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "..", "OneDrive", "Documents", "newSSA", "ssa-platform")))

async def run_tests():
    print("=== SSA Tracking Platform Verification ===")
    
    # Set up test database env
    os.environ["TESTING"] = "true"
    os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///./test_ssa.db"
    
    from app.database import init_db, async_session_maker, engine
    from app.models import SpaceObject
    from app.math_engine import propagate_satellite
    from app.ingestion import run_ingestion_pipeline, classify_orbit
    
    # 1. Initialize DB
    print("\n1. Initializing SQLite Database...")
    await init_db()
    print("Database tables initialized.")

    # 2. Verify Orbit Classification
    print("\n2. Verifying Orbit Classification Logic...")
    tests = [
        # Mean motion (revs/day), Eccentricity -> Expected class
        (15.5, 0.001, "LEO"),
        (2.0, 0.01, "MEO"),
        (1.0027, 0.0001, "GEO"),
        (2.0, 0.74, "HEO"),
    ]
    for mm, ecc, expected in tests:
        actual = classify_orbit(mm, ecc)
        print(f"  MM: {mm:7.4f} | ECC: {ecc:5.3f} -> Class: {actual} (Expected: {expected})")
        assert actual == expected, f"Classification failed: MM {mm}, ECC {ecc}"
    print("Orbit classification verification passed!")

    # 3. Insert a mock SpaceObject and run propagation
    print("\n3. Testing SGP4 Propagation Engine...")
    async with async_session_maker() as session:
        # Create a test ISS record
        test_sat = SpaceObject(
            norad_id="25544",
            name="ISS (ZARYA) TEST",
            epoch=datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=2),
            mean_motion=15.498,
            eccentricity=0.0008,
            inclination=51.64,
            raan=120.0,
            arg_of_pericenter=45.0,
            mean_anomaly=50.0,
            bstar=0.0001,
            mean_motion_dot=0.0,
            mean_motion_ddot=0.0,
            orbit_type="LEO",
            data_source="CelesTrak"
        )
        session.add(test_sat)
        await session.commit()
        await session.refresh(test_sat)
        
        # Propagate it
        now = datetime.datetime.now(datetime.timezone.utc)
        x, y, z = propagate_satellite(test_sat, now)
        print(f"  ISS Position ECEF (m) at {now.isoformat()}:")
        print(f"    X: {x:,.2f}")
        print(f"    Y: {y:,.2f}")
        print(f"    Z: {z:,.2f}")
        assert abs(x) > 0 or abs(y) > 0 or abs(z) > 0, "Coordinates propagated to all zeros!"
        print("SGP4 Propagation passed.")

    # 4. Verify priority merging logic
    print("\n4. Testing Ingestion Pipeline & Priority Merging...")
    async with async_session_maker() as session:
        # Before pipeline runs, check if we have the overridable satellite GOES 16 (41866)
        # If it doesn't exist, we insert a placeholder from CelesTrak so we can verify the overwrite
        goes_init = SpaceObject(
            norad_id="41866",
            name="GOES 16",
            epoch=datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=1),
            mean_motion=1.0027,
            eccentricity=0.0001,
            inclination=0.01,
            raan=110.0,
            arg_of_pericenter=35.0,
            mean_anomaly=5.0,
            bstar=0.00001,
            mean_motion_dot=0.0,
            mean_motion_ddot=0.0,
            orbit_type="GEO",
            data_source="CelesTrak"
        )
        session.add(goes_init)
        await session.commit()
        print("Inserted initial GEO satellite GOES 16 (CelesTrak) into database.")

    # We run the ingestion pipeline. Since Uvicorn isn't running, it will automatically fall back to mock data files.
    # We will verify that GOES 16 is overwritten and data_source is updated to ISON.
    print("Running data sync ingestion pipeline...")
    async with async_session_maker() as session:
        await run_ingestion_pipeline(session, ison_url="http://unreachable-dev-url.mock/datasheet")
        
    # Check results
    async with async_session_maker() as session:
        from sqlmodel import select
        # Verify GOES 16 priority rule
        result = await session.exec(select(SpaceObject).where(SpaceObject.norad_id == "41866"))
        goes_updated = result.first()
        print("\n  Verifying Override on GEO satellite GOES 16:")
        print(f"    Name: {goes_updated.name}")
        print(f"    Data Source: {goes_updated.data_source} (Expected: ISON)")
        print(f"    Mean Motion: {goes_updated.mean_motion} (Expected: 1.0027123)")
        print(f"    RAAN: {goes_updated.raan} (Expected: 115.3)")
        assert goes_updated.data_source == "ISON", "Priority rule failed: GEO satellite was not overwritten by ISON!"
        assert goes_updated.mean_motion == 1.0027123, "Priority rule failed: attributes not overwritten!"
        
        # Verify new ISON specific satellite ingestion
        result_new = await session.exec(select(SpaceObject).where(SpaceObject.norad_id == "99001"))
        new_sat = result_new.first()
        print("\n  Verifying New Deep Space ISON Satellite:")
        print(f"    Name: {new_sat.name}")
        print(f"    Data Source: {new_sat.data_source} (Expected: ISON)")
        assert new_sat is not None, "Scraped satellite not found in database!"
        
    print("\nAll pipeline verification steps completed successfully!")
    
    # Clean up test database
    await engine.dispose()
    if os.path.exists("./test_ssa.db"):
        os.remove("./test_ssa.db")
        print("Cleaned up temporary test database.")

if __name__ == "__main__":
    asyncio.run(run_tests())
