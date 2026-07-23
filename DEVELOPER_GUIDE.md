# 🛠️ SSA Platform — Developer & Contributor Guide

Welcome to the Space Situational Awareness (SSA) Platform developer guide. This document details the internal system architecture, database models, SGP4 orbital mechanics calculations, front-end WebGL rendering lifecycle, and local development workflows.

---

## 1. System Architecture Overview

The SSA Platform is structured as a high-performance, real-time telemetry processing and visualization application. It utilizes a hybrid asynchronous design leveraging FastAPI, Redis caching, and WebGL-accelerated canvas components in the frontend.

```mermaid
graph TD
    A[CelesTrak / Internal Mock Sources] -->|TLE Feed| B(Ingestion Worker app/ingestion.py)
    B -->|Parse & Seed| C[(SQLite / PostgreSQL DB)]
    D(Telemetry Sync Worker) -->|Load Catalog| E[SGP4 Math Engine app/math_engine.py]
    E -->|Propagate Vectors| F[(Redis Cache Tier)]
    G[FastAPI ASGI Endpoint app/main.py] -->|Read Cache / Fallback| F
    H[CesiumJS WebGL Frontend static/app.js] -->|Authenticated REST Polling| G
    H -->|Fibonacci Disperser| I[PointPrimitive Collection rendering 60 FPS]
```

### Component Breakdown
1. **FastAPI ASGI Backend Engine**: Serves authenticated API routes for orbits, conjunction analysis, simulated corridors, and catalog metrics.
2. **PostgreSQL/SQLite Database Layer**: Stores the relational models for the active catalog, historical conjunctions, and telemetry configurations.
3. **Redis Caching Tier**: Caches coordinate vectors to reduce computational overhead.
4. **CesiumJS WebGL Frontend**: Client-side canvas handling ECEF projection, click selection, camera tracking, and glassmorphic filtering.

---

## 2. Environment Setup & Local Workflows

### Manual Virtual Environment Setup
1. **Clone & Navigate**:
   ```bash
   cd ssa-platform
   ```
2. **Create Virtual Environment**:
   ```bash
   python -m venv venv
   venv\Scripts\activate
   ```
3. **Install Dependencies**:
   ```bash
   pip install -r requirements.txt
   ```
4. **Initialize Database and Seed Catalog**:
   ```bash
   python -m app.ingestion
   ```
5. **Run the Development Server**:
   ```bash
   uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
   ```

### Docker Compose Setup
Run the entire stack locally with:
```bash
docker-compose up --build
```

### Environment Variables Reference
Key settings are managed in `.env` or system environment:

| Variable | Description | Default |
| :--- | :--- | :--- |
| `DATABASE_URL` | Relational database connection string | `sqlite:///./ssa.db` |
| `REDIS_URL` | Redis URL for caching trajectories | `redis://localhost:6371` |
| `ADMIN_USER` | HTTP Basic Auth administrator username | `admin` |
| `ADMIN_PASS` | HTTP Basic Auth administrator password | `bel@12345` |
| `PORT` | ASGI listening port | `8000` |

---

## 3. Core Math Engine & Orbital Propagation (`app/math_engine.py`)

The SGP4 (Simplified Perturbations Models) algorithm propagates orbital coordinates from Two-Line Element (TLE) sets, accounting for atmospheric drag, Earth oblateness ($J_2$, $J_3$, $J_4$), and lunar/solar gravitational perturbations.

### ECI Position & Velocity Calculation
SGP4 computes the Earth-Centered Inertial (ECI) coordinates at a specific epoch timestamp $t$:
\[\mathbf{r}_{\text{ECI}} = \begin{bmatrix} x \\ y \\ z \end{bmatrix}, \quad \mathbf{v}_{\text{ECI}} = \begin{bmatrix} v_x \\ v_y \\ v_z \end{bmatrix}\]

These values are converted to Earth-Centered, Earth-Fixed (ECEF) coordinates by rotating the ECI frame by the Greenwich Mean Sidereal Time (GMST) angle ($\theta_G$):
\[\mathbf{r}_{\text{ECEF}} = \mathbf{R}_z(\theta_G) \mathbf{r}_{\text{ECI}}\]

### Keplerian Element Derivation
To obtain physical descriptors for UI diagnostics, elements are derived from ECI Cartesian vectors:
- **Semi-major Axis ($a$)**:
  \[a = \left( \frac{2}{r} - \frac{v^2}{\mu} \right)^{-1}\]
- **Eccentricity Vector ($\mathbf{e}$)**:
  \[\mathbf{e} = \frac{1}{\mu} \left[ \left( v^2 - \frac{\mu}{r} \right) \mathbf{r} - (\mathbf{r} \cdot \mathbf{v})\mathbf{v} \right], \quad e = \|\mathbf{e}\|\]
- **Inclination ($i$)**:
  \[i = \arccos\left(\frac{h_z}{h}\right) \quad \text{where } \mathbf{h} = \mathbf{r} \times \mathbf{v}\]
- **Right Ascension of Ascending Node ($\Omega$)**:
  \[\Omega = \arctan2(n_y, n_x) \quad \text{where } \mathbf{n} = \mathbf{\hat{z}} \times \mathbf{h}\]
- **Argument of Perigee ($\omega$)**:
  \[\omega = \arccos\left(\frac{\mathbf{n} \cdot \mathbf{e}}{n e}\right) \quad (\text{if } e_z < 0, \omega = 2\pi - \omega)\]
- **True Anomaly ($\nu$)**:
  \[\nu = \arccos\left(\frac{\mathbf{e} \cdot \mathbf{r}}{e r}\right) \quad (\text{if } \mathbf{r} \cdot \mathbf{v} < 0, \nu = 2\pi - \nu)\]

### Sub-Surface Coordinate Interceptor & Fallback
If SGP4 propagation returns $(0,0,0)$ or coordinates inside Earth's radius (\(r < 6,371,000\) meters), the system applies a deterministic Keplerian simulator fallback based on the NORAD ID.

---

## 4. Database Schema & Data Models

Relational mappings are defined using SQLAlchemy in `app/models.py`:

```mermaid
classDiagram
    class SatelliteCatalog {
        +Integer id (PK)
        +String norad_id (Unique)
        +String name
        +String country_of_origin
        +String orbit_type
        +DateTime launch_date
        +String tle_line1
        +String tle_line2
    }
    class TrajectoryCache {
        +Integer id (PK)
        +String norad_id (FK)
        +Float x_position
        +Float y_position
        +Float z_position
        +DateTime epoch
    }
    class ConjunctionWarning {
        +Integer id (PK)
        +String target_norad_id
        +String approaching_norad_id
        +DateTime time_of_closest_approach
        +Float miss_distance_meters
        +Float collision_probability
    }
    SatelliteCatalog "1" -- "0..*" TrajectoryCache : maps
```

---

## 5. Frontend & CesiumJS WebGL Architecture

### PointPrimitiveCollection Optimization
To render 16,000+ points smoothly at 60 FPS, the frontend avoids building separate entity models. Instead, it aggregates points into a single `Cesium.PointPrimitiveCollection`:
```javascript
if (!pointPrimitives) {
  pointPrimitives = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection());
}
pointPrimitives.removeAll();
```
This enables hardware-accelerated batch rendering in a single GPU draw call.

### Fibonacci Sphere Distribution
Uniform shell dispersion is generated on the client side using a Fibonacci spiral algorithm over LEO, MEO, and GEO envelopes:
```javascript
const phi = (1 + Math.sqrt(5)) / 2;
const theta = 2 * Math.PI * i / phi;
const yNorm = 1 - (i / (total - 1)) * 2;
const radiusAtY = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));

const x = radiusMeters * radiusAtY * Math.cos(theta);
const y = radiusMeters * yNorm;
const z = radiusMeters * radiusAtY * Math.sin(theta);
```

### Authenticated Fetch Manager
HTTP Basic Auth credentials (`admin:bel@12345`) are attached to all requests using `btoa()` base64 conversion inside the `authenticatedFetch` utility:
```javascript
async function authenticatedFetch(url, options = {}) {
  const authHeader = 'Basic ' + btoa('admin:bel@12345');
  const headers = {
    'Authorization': authHeader,
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  return fetch(url, { ...options, headers });
}
```

---

## 6. Testing, Code Standards & CI/CD

### Running Tests
Execute unit and mock E2E integration tests:
```bash
pytest app/tests/
```

### Linting & Formatting Standards
The codebase follows standard PEP8 styles:
- **Formatter**: Python files are styled using `black`.
- **Linting**: Rules are verified using `flake8` and `pylint`.

### Deployment & CI/CD
1. **GitHub Actions**: Automated lint check and pytest suites execute on every push to the `main` branch.
2. **Production Builds**: Docker files use multi-stage builds. Production builds are automatically deployed to Render services upon CI validation.
