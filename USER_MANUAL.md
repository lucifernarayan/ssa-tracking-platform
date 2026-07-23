# 📖 SSA Platform — End-User Operations Manual

Welcome to the Space Situational Awareness (SSA) Platform operations manual. This guide is designed to help space analysts, orbital operators, and tracking enthusiasts navigate the 3D dashboard, inspect active satellite catalogs, perform collision conjunction analyses, and simulate orbital insertions.

---

## 1. Platform Overview & Getting Started

### Platform Mission & Capabilities
The SSA Platform provides real-time tracking, orbital propagation, collision risk analysis, and launch modeling tools. The platform empowers users to monitor over 16,000 active orbital assets, identify conjunction threats, simulate prospective flight paths, and review global space intelligence feeds.

### System Access & Authentication
1. **Accessing the Dashboard**: Launch your browser and navigate to the deployment address (default local URL: `http://127.0.0.1:8000/`).
2. **Clearance Login**:
   - Upon loading, the system presents a secure Operator Portal.
   - Enter your assigned Clearance Credentials:
     - **Operator ID**: `admin`
     - **Access Key**: `bel@12345`
   - Click **Submit** to establish the secure link and fetch the telemetry data.

### Interface Navigation Layout
- **Global 3D Orbital Map**: The main interactive CesiumJS WebGL globe rendering the real-time satellite swarm.
- **Top Operations Bar**: Contains system integrity status meters, total tracked targets statistics count, and the manual **Sync Data** action button.
- **Left Navigation Menu**: Provides tabs to switch between the 3D Map View, Conjunction Warning Hub, Pre-Launch Simulator, and Global Intel newsroom.
- **Right Satellite Inventory Drawer**: The collapsible glassmorphic panel containing search tools, filters, and list cards.

---

## 2. 3D Orbital Globe & Visual Controls

### Understanding Orbital Regimes & Color Coding
The satellite points rendered on the WebGL canvas are categorized by their orbital shell altitude:
- 🔵 **Cyan (LEO)**: Low Earth Orbit ($500 \text{ km} - 1,600 \text{ km}$) — Swarm of communication and earth observation assets.
- 🟡 **Yellow (MEO)**: Medium Earth Orbit ($\approx 20,200 \text{ km}$) — GPS and navigation constellation clusters.
- 🟢 **Green (GEO)**: Geostationary Orbit ($\approx 35,786 \text{ km}$) — High-altitude communications and meteorological satellites.
- 🔴 **Red (HEO)**: High Eccentricity & Specialty Orbits — Highly eccentric, specialty, or maneuvered objects.

### Mouse & Gesture Navigation
Navigate the 3D workspace seamlessly with standard mouse actions:
- **Pan / Rotate**: Left-click anywhere in empty space on the globe and drag to rotate the view.
- **Zoom**: Use your mouse scroll wheel to zoom in closer or zoom out to space view. Alternatively, use the `+` / `-` buttons on the on-screen navigation widget.
- **Tilt / Pitch**: Right-click and drag (or hold the middle scroll wheel down and drag) to change the camera's viewing pitch angle.
- **Target Focus**: Left-click any satellite point primitive on the globe to lock onto the target. The camera will automatically fly to the selected object and track its vector.

---

## 3. Satellite Inventory & Search Filtering

The Right Inventory Drawer allows analysts to filter and inspect space assets dynamically:

### Using the Search Bar
- Click inside the **Search** input field in the right drawer header.
- Type any portion of a satellite's name (e.g., `STARLINK`, `SENTINEL`, `BEIDOU`) or enter its 5-digit NORAD catalog ID.
- The list cards and the 3D globe primitives will filter in real-time.

### Country & Regime Filtering
- **Country Dropdown**: Select a country code (e.g., `US`, `RU`, `CN`, `IN`, `ESA`) to display only assets launched or operated by that state.
- **Orbit Dropdown**: Choose between `All Orbits`, `LEO`, `MEO`, or `GEO` to isolate specific altitude regimes.

### Satellite Detail Cards
- Cards in the scrollable drawer display the **Satellite Name**, **NORAD ID**, **Orbit Class**, and **Country** tags.
- Clicking on a card locks the tracking camera onto that specific satellite and centers the viewport.

---

## 4. Advanced Operational Modules

### Global Intel Feed
- Located under the **Intel Feed** tab on the left navigation menu.
- Displays live aerospace news articles and real-time catalog growth metrics.
- Summarizes the total catalog size, 24-hour additions, and percentage distributions by country of origin.

### Collision Warnings & Conjunctions
- Access the **Conjunctions** view to inspect close-approach telemetry records.
- Identifies active targets with predicted conjunctions inside a $\le 5 \text{ km}$ threshold.
- Lists the approaching objects, Time of Closest Approach (TCA), calculated miss distance, and overall collision probability index.

### Launch & Re-Entry Simulator
- Navigate to the **Simulator** tab.
- Input insertion elements:
  - **Inclination**: Launch inclination angle ($0^\circ - 180^\circ$).
  - **Apogee**: Peak orbital altitude in kilometers.
  - **Perigee**: Lowest orbital altitude in kilometers.
- Click **Execute Pre-Launch Simulation** to calculate intersecting orbits and conjunction risk warnings.

### Behavioral Anomalies
- The system flags sudden orbital perturbations, unexpected maneuvers (deviation from SGP4 propagation vectors), or sub-surface coordinate discrepancies.
- Anomalies are highlighted with warning badges on detail panels.

---

## 5. Troubleshooting & Frequently Asked Questions

### 1. The screen shows a "TELEMETRY DISCONNECTED" warning modal. How do I fix it?
- This occurs when the network link to the FastAPI server is interrupted.
- Make sure your server is running, and click **Retry Link** on the loading overlay.

### 2. Can I manually reset the camera and zoom out?
- Yes. Click the **Home** button (house icon) on the on-screen navigation widget to reset the view and display the entire geocentric orbital swarm.

### 3. The 3D view is stuttering or running slow.
- The 3D canvas leverages WebGL primitive hardware acceleration. However, running multiple browser tabs or processing other GPU-heavy apps may decrease performance. Clear your browser cache and hard reload (`Ctrl + F5`) to restore performance.

### 4. Who do I contact for clearance upgrades?
- Contact the System Administrator or IT Helpdesk for operational role clearance modifications.
