# Space Situational Awareness (SSA) Tracking Platform

A high-performance, full-stack orbital visualization and tracking system capable of propagating and rendering high-density satellite swarms (14,000+ assets) in real time. The platform integrates a resilient Python asynchronous data ingestion pipeline with an accelerated WebGL 3D globe visualization layer.

## Architecture Overview

The system uses a decoupled client-server architecture built for low-latency coordinate data serving and interactive hardware-accelerated rendering.

*   **Backend Engine:** Built with FastAPI, utilizing SQLModel (SQLAlchemy over Asyncio) for asynchronous ORM operations, SQLite for persistent storage, and Redis for trajectory coordinate caching.
*   **Mathematical Propagation:** Integrates the SGP4 (Simplified General Perturbations 4) orbital mechanics model to calculate real-time Cartesian coordinate vectors ($X, Y, Z$ in meters) relative to the geocentric inertial frame.
*   **Frontend Interface:** Built on CesiumJS (WebGL canvas engine) utilizing specialized point primitive collections for direct GPU rendering injection.

---

## Technical Features

### Backend Architecture & Ingestion Pipeline
*   **Resilient Ingestion:** Features a cascading dictionary parsing sequence that handles erratic data schemas from CelesTrak GP (General Perturbation) inputs without breaking batch streams.
*   **Redis Caching Vector:** Tracks coordinates up to the exact millisecond, writing trajectory payloads directly to a high-speed Redis memory buffer with automatic 60-second invalidation rules.
*   **On-Demand Invalidation:** Automatically flushes stale trajectory cache blocks upon triggering a background dataset synchronization pass (`/api/v1/ssa/sync`).

### Frontend Visualization & UI/UX Upgrades
*   **GPU Point Stabilization:** Binds tracking coordinates directly to a re-bindable `PointPrimitiveCollection` lifecycle layer. Instead of generating heavy individual entity nodes, it streams raw Cartesian tracking metrics into the GPU canvas in one batch execution layout.
*   **Tactical Navigation HUD Panel:** Integrated a sleek, glassmorphic right-aligned side panel overlay containing precision camera control mechanisms:
    *   **Zoom In (+):** Smooth forward programmatic camera step calculations based on current cartographic height vectors.
    *   **Zoom Out (-):** Symmetrical smooth camera translations outward.
    *   **Default View (Home):** A 2-second geocentric camera flight animation returning the viewport cleanly to global deep space.
*   **Gateway Credential Verification:** The dashboard environment is protected by an administrative interface gate layer validating incoming credentials cleanly against isolated parameters (`admin` / `bel@12345`).

---

## File Structure

```text
ssa-platform/
├── app/
│   ├── database.py       # Asynchronous database connection & engine initialization
│   ├── ingestion.py      # Resilient multi-key data extraction & parsing mechanics
│   ├── main.py           # FastAPI endpoints, background tasks, & Redis cache loops
│   ├── math_engine.py    # SGP4 coordinate propagation logic
│   └── models.py         # SQLModel database schemas (SpaceObject)
├── static/
│   ├── app.js            # CesiumJS primitives manager, HUD controls, & auth validator
│   ├── index.html        # Glassmorphic user dashboard UI layout
│   └── styles.css        # Visual styles, layout variables, and responsive HUD grids
├── Dockerfile            # Container deployment configurations
├── requirements.txt      # Main Python system dependencies
└── README.md             # Systems documentation

```

---

## Quick Start & Installation

### Prerequisite Environment Configurations

Ensure your system contains Python 3.10+, SQLite3, and a running Redis caching server instance.

1. **Clone the Repository:**
```bash
git clone [https://github.com/lucifernarayan/ssa-tracking-platform.git](https://github.com/lucifernarayan/ssa-tracking-platform.git)
cd ssa-tracking-platform

```


2. **Establish Environment Dependencies:**
```bash
python -m venv venv
source venv/bin/activate  # On Windows use: .\venv\Scripts\activate
pip install -r requirements.txt

```


3. **Initialize the Server Instance:**
```bash
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

```


4. **Trigger Database Ingestion Pipeline:**
Open a separate shell environment and run the following command to populate the database tables with the full space tracking inventory:
```bash
# Using PowerShell:
Invoke-RestMethod -Method Post -Uri "[http://127.0.0.1:8000/api/v1/ssa/sync](http://127.0.0.1:8000/api/v1/ssa/sync)"

# Using cURL:
curl -X POST "[http://127.0.0.1:8000/api/v1/ssa/sync](http://127.0.0.1:8000/api/v1/ssa/sync)"

```


5. **Access Application Panel:**
Open your browser to `http://127.0.0.1:8000/`. Use the security gate access keys (`admin` / `bel@12345`) to authenticate and initialize the 3D high-density satellite cloud matrix view.

