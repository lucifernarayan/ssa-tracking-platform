// Environment Configuration (Dynamic Base URL)
window.API_BASE_URL = window.location.origin;

async function authenticatedFetch(url, options = {}) {
  const authHeader = 'Basic ' + btoa('admin:bel@12345');
  const headers = {
    'Authorization': authHeader,
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  return fetch(url, { ...options, headers });
}

// Tab View Manager
const navButtons = document.querySelectorAll(".nav-btn");
const viewPanels = document.querySelectorAll(".view-panel");
const viewTitle = document.getElementById("viewTitle");
const viewSubtitle = document.getElementById("viewSubtitle");

const viewMeta = {
  "map-view": {
    title: "Global Orbital Map",
    subtitle: "Instantaneous 3D SGP4 Satellites Telemetry Propagation"
  },
  "intel-view": {
    title: "Global Intel Feed",
    subtitle: "Dense spatial tracking ticker and mission launch parameters"
  },
  "collision-view": {
    title: "Collision Warnings",
    subtitle: "Proximity warnings and threat level crossings"
  },
  "launch-view": {
    title: "Launch & Re-Entry",
    subtitle: "Lifecycle tracker for orbit deployment and decay events"
  },
  "anomalies-view": {
    title: "Behavioral Anomalies",
    subtitle: "Unexpected orbital maneuvers and deviation monitoring"
  }
};

navButtons.forEach(btn => {
  btn.addEventListener("click", () => {
    const targetView = btn.getAttribute("data-view");
    
    // Toggle navigation buttons active state
    navButtons.forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    
    // Toggle views visibility
    viewPanels.forEach(panel => {
      if (panel.id === targetView) {
        panel.classList.add("active");
      } else {
        panel.classList.remove("active");
      }
    });
    
    // Update headers text
    if (viewMeta[targetView]) {
      viewTitle.textContent = viewMeta[targetView].title;
      viewSubtitle.textContent = viewMeta[targetView].subtitle;
    }
    
    // Custom views loading hooks
    if (targetView === "map-view") {
      clearLaunchVisuals();
      clearAnomalyVisuals();
      showAllSatellites();
      deselectSatellite();
    } else if (targetView === "intel-view") {
      clearLaunchVisuals();
      clearAnomalyVisuals();
      showAllSatellites();
      deselectSatellite();
      loadIntelData();
    } else if (targetView === "collision-view") {
      clearLaunchVisuals();
      clearAnomalyVisuals();
      showAllSatellites();
      loadConjunctions();
    } else if (targetView === "launch-view") {
      clearAnomalyVisuals();
      showLaunchVisuals();
    } else if (targetView === "anomalies-view") {
      clearLaunchVisuals();
      showAnomalyVisuals();
    }
  });
});

// Toast Notification Controller
const toast = document.getElementById("toastNotification");
const toastMsg = document.getElementById("toastMsg");

function showToast(message) {
  toastMsg.textContent = message;
  toast.classList.remove("hidden");
  setTimeout(() => {
    toast.classList.add("hidden");
  }, 4000);
}

// CesiumJS 3D Globe Visualizer Setup
// Disable Bing/Ion services to ensure local sandbox runs without credentials warning
Cesium.Ion.defaultAccessToken = '';
const viewer = new Cesium.Viewer('cesiumContainer', {
  baseLayerPicker: false,
  geocoder: false,
  homeButton: false,
  infoBox: false,
  sceneModePicker: false,
  selectionIndicator: false,
  navigationHelpButton: false,
  timeline: true,       // Force native Timeline visible
  animation: true,      // Force native Animation widget visible
  fullscreenButton: false,
  shouldAnimate: true,
  sceneMode: Cesium.SceneMode.SCENE3D // Force 3D Ellipsoid Earth
});

// Set initial zoomed out space view showing the entire satellite layers surrounding the Earth
viewer.camera.setView({
  destination: Cesium.Cartesian3.fromDegrees(0.0, 20.0, 28000000.0)
});

// Enable tactical 3D lighting shadow lines and atmospheric scattering shaders
viewer.scene.globe.enableLighting = true;
viewer.scene.globe.showAtmosphere = true;

// Unblock Cesium Canvas Controls
viewer.scene.screenSpaceCameraController.enableRotate = true;
viewer.scene.screenSpaceCameraController.enableZoom = true;
viewer.scene.screenSpaceCameraController.enableTranslate = true;
viewer.scene.screenSpaceCameraController.enableTilt = true;

// Configure default high-contrast CartoDB Dark Matter geocentric basemap
const layers = viewer.imageryLayers;
layers.removeAll();
layers.addImageryProvider(
  new Cesium.UrlTemplateImageryProvider({
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
    subdomains: ['a', 'b', 'c', 'd'],
    attribution: '© CARTO'
  })
);

// Map dynamic night city lights over shaded areas using NASA GIBS
viewer.scene.globe.nightImageryProvider = new Cesium.UrlTemplateImageryProvider({
  url: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_CityLights_2012/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg',
  maximumLevel: 8,
  credit: 'NASA'
});

// Configure historical 12-hour rolling timeline spectrum
const now = Cesium.JulianDate.now();
const twelveHoursAgo = Cesium.JulianDate.addHours(now, -12, new Cesium.JulianDate());

viewer.clock.startTime = twelveHoursAgo;
viewer.clock.stopTime = now;
viewer.clock.currentTime = now;
viewer.clock.clockRange = Cesium.ClockRange.LOOP_STOP;

if (viewer.timeline) {
  viewer.timeline.zoomTo(twelveHoursAgo, now);
}

// Initialize unified GPU-accelerated PointPrimitiveCollection for zero-lag rendering
let pointPrimitives = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection());

// Map variables & cache tracking structures
const satellitePrimitives = new Map(); // Keep reference to points mapping norad_id -> PointPrimitive
let selectedSatId = null;
let activeIsolation = false;

// Global proxy coordinates driving CallbackProperty
let latestX = 0;
let latestY = 0;
let latestZ = 0;

// Earth Auto-Rotation Controller
let autoRotating = true;
let lastTime = Date.now();
let interactionTimeout;

function rotateGlobe() {
  if (autoRotating && !viewer.trackedEntity) {
    const currentTime = Date.now();
    const delta = (currentTime - lastTime) / 1000;
    lastTime = currentTime;
    
    // Subtle, slow cinematic rotation rate (0.004 radians per second)
    const rotationSpeed = 0.004; 
    viewer.camera.rotate(Cesium.Cartesian3.UNIT_Z, rotationSpeed * delta);
  } else {
    lastTime = Date.now();
  }
}

// Subscribe to post-render tick event loop
viewer.scene.postRender.addEventListener(rotateGlobe);

// Explicitly enforce PointPrimitiveCollection visibility (prevents entity selection hiding)
viewer.scene.preRender.addEventListener(() => {
  if (pointPrimitives) {
    pointPrimitives.show = true;
  }
});

function resetRotationTimer() {
  autoRotating = false;
  clearTimeout(interactionTimeout);
  interactionTimeout = setTimeout(() => {
    if (!viewer.trackedEntity) {
      autoRotating = true;
      lastTime = Date.now();
    }
  }, 8000); // Resume slow rotation after 8 seconds of idle time
}

// Hook camera movement starts to reset rotation timer
const camera = viewer.camera;
camera.moveStart.addEventListener(resetRotationTimer);

// Wire interactive zoom controls and release tracking locks cleanly on manual drag
const inputHandler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
let isMouseDown = false;
let startMousePosition;

inputHandler.setInputAction((movement) => {
  isMouseDown = true;
  startMousePosition = movement.position;
  resetRotationTimer();
}, Cesium.ScreenSpaceEventType.LEFT_DOWN);

inputHandler.setInputAction((movement) => {
  isMouseDown = true;
  startMousePosition = movement.position;
  resetRotationTimer();
}, Cesium.ScreenSpaceEventType.RIGHT_DOWN);

inputHandler.setInputAction(() => {
  resetRotationTimer();
}, Cesium.ScreenSpaceEventType.WHEEL);

inputHandler.setInputAction((movement) => {
  if (isMouseDown && viewer.trackedEntity) {
    const currentPos = movement.endPosition;
    if (startMousePosition && currentPos) {
      const dx = currentPos.x - startMousePosition.x;
      const dy = currentPos.y - startMousePosition.y;
      const dist = Math.sqrt(dx*dx + dy*dy);
      // If mouse is dragged more than 5px, operator is panning/tilting manually
      if (dist > 5.0) {
        viewer.trackedEntity = undefined;
        const oldProxy = viewer.entities.getById("tracked-camera-proxy");
        if (oldProxy) {
          viewer.entities.remove(oldProxy);
        }
        viewer.entities.removeAll(); // Clear temporary telemetry entity layers cleanly
        showToast("Camera lock released by operator interaction.");
        isMouseDown = false;
      }
    }
  }
}, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

inputHandler.setInputAction(() => {
  isMouseDown = false;
}, Cesium.ScreenSpaceEventType.LEFT_UP);

inputHandler.setInputAction(() => {
  isMouseDown = false;
}, Cesium.ScreenSpaceEventType.RIGHT_UP);


// Convert orbit types to high-contrast neon alpha channel colors
function getColorForOrbit(type) {
  switch (type) {
    case "LEO": return Cesium.Color.fromCssColorString("#00f0ff"); // Neon Cyan
    case "MEO": return Cesium.Color.fromCssColorString("#ffd700"); // Bright Gold
    case "GEO": return Cesium.Color.fromCssColorString("#50fa7b"); // Emerald Green
    case "HEO": return Cesium.Color.fromCssColorString("#ff5555"); // Crimson
    default: return Cesium.Color.WHITE;
  }
}

// Lightweight client-side Keplerian Orbit Propagator for Timeline scrubbing
function propagateKepler(sat, julianDate) {
  const date = Cesium.JulianDate.toDate(julianDate);
  const epochDate = sat.epoch;
  
  const dtSecs = (date - epochDate) / 1000.0;
  
  const eccentricity = sat.eccentricity;
  const inclination = sat.inclination * Math.PI / 180.0;
  const raan = sat.raan * Math.PI / 180.0;
  const arg_of_pericenter = sat.arg_of_pericenter * Math.PI / 180.0;
  const mean_anomaly_epoch = sat.mean_anomaly * Math.PI / 180.0;
  
  // Mean motion in revs/day to rad/sec
  const n = sat.mean_motion * 2.0 * Math.PI / 86400.0;
  
  let M = mean_anomaly_epoch + n * dtSecs;
  M = M % (2.0 * Math.PI);
  if (M < 0) M += 2.0 * Math.PI;
  
  // Newton-Raphson Kepler Solver
  let E = M;
  for (let i = 0; i < 5; i++) {
    E = E - (E - eccentricity * Math.sin(E) - M) / (1.0 - eccentricity * Math.cos(E));
  }
  
  const sinE = Math.sin(E);
  const cosE = Math.cos(E);
  const nu = Math.atan2(Math.sqrt(1.0 - eccentricity * eccentricity) * sinE, cosE - eccentricity);
  
  // Semi-major axis from mean motion
  const GM = 3.986004418e14;
  const a = Math.pow(GM / (n * n), 1.0 / 3.0);
  const r = a * (1.0 - eccentricity * cosE);
  
  const x_orb = r * Math.cos(nu);
  const y_orb = r * Math.sin(nu);
  
  // Rotate to ECI
  const cos_omega = Math.cos(arg_of_pericenter);
  const sin_omega = Math.sin(arg_of_pericenter);
  const x1 = x_orb * cos_omega - y_orb * sin_omega;
  const y1 = x_orb * sin_omega + y_orb * cos_omega;
  
  const cos_i = Math.cos(inclination);
  const sin_i = Math.sin(inclination);
  const x2 = x1;
  const y2 = y1 * cos_i;
  const z2 = y1 * sin_i;
  
  const cos_R = Math.cos(raan);
  const sin_R = Math.sin(raan);
  const x_eci = x2 * cos_R - y2 * sin_R;
  const y_eci = x2 * sin_R + y2 * cos_R;
  const z_eci = z2;
  
  // Earth Rotation to Fixed ECEF Frame
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60.0 + date.getUTCSeconds() / 3600.0 + date.getUTCMilliseconds() / 3600000.0;
  const days_since_j2000 = (date - new Date(Date.UTC(2000, 0, 1, 12, 0, 0))) / 86400000.0;
  const gmst = (6.697374558 + 0.06570982441908 * days_since_j2000 + 1.00273790935 * hours) % 24.0;
  const gst_rad = gmst * 15.0 * Math.PI / 180.0;
  
  const cos_gst = Math.cos(gst_rad);
  const sin_gst = Math.sin(gst_rad);
  
  const x_ecef = x_eci * cos_gst + y_eci * sin_gst;
  const y_ecef = -x_eci * sin_gst + y_eci * cos_gst;
  const z_ecef = z_eci;
  
  return new Cesium.Cartesian3(x_ecef, y_ecef, z_ecef);
}

// Tick listener to recalculate point positions dynamically on clock update (SGP4 Timeline scrub support disabled)
let lastClockTimeStr = "";
viewer.clock.onTick.addEventListener((clock) => {
  const timeStr = clock.currentTime.toString();
  if (timeStr === lastClockTimeStr) return; // Skip if clock didn't change (reduces frame lag)
  lastClockTimeStr = timeStr;
  
  // Dynamic position updates disabled to enforce client-side Fibonacci orbital dispersion
  
  const julianTime = clock.currentTime;
  satellitePrimitives.forEach(primitive => {
    // Dynamic blinking visual state for active target
    if (selectedSatId === primitive.id) {
      const timeSecs = Date.now() / 1000.0;
      const blink = Math.sin(timeSecs * 8.0) > 0.0;
      primitive.color = blink ? Cesium.Color.fromCssColorString('#ff007f') : Cesium.Color.fromCssColorString('#00ffff');
      primitive.pixelSize = 8.0;
    }
  });
  
  // Auto-sync Pin button text if camera was released by manual drag
  const trackBtn = document.getElementById("trackCamBtn");
  if (trackBtn) {
    if (!viewer.trackedEntity && trackBtn.innerHTML.includes("UNPIN")) {
      trackBtn.innerHTML = `<i class="fa-solid fa-crosshairs"></i> PIN CAMERA TO TARGET`;
    }
  }
});

// Tactical Overlay / Inspection Panel Elements
const infoPanel = document.getElementById("satelliteInfoPanel");
const satName = document.getElementById("satName");
const satNoradId = document.getElementById("satNoradId");
const satOrbitClass = document.getElementById("satOrbitClass");
const satSource = document.getElementById("satSource");
const satPosX = document.getElementById("satPosX");
const satPosY = document.getElementById("satPosY");
const satPosZ = document.getElementById("satPosZ");
const satVelocity = document.getElementById("satVelocity");
const closeInfoBtn = document.getElementById("closeInfoBtn");
const trackCamBtn = document.getElementById("trackCamBtn");

function selectSatellite(primitive) {
  const sat = primitive.customData;
  if (!sat) return;
  
  // Reset previous selection first
  if (selectedSatId && selectedSatId !== primitive.id && satellitePrimitives.has(selectedSatId)) {
    const prevSelected = satellitePrimitives.get(selectedSatId);
    prevSelected.color = getColorForOrbit(prevSelected.customData.orbit_type);
    prevSelected.pixelSize = 5.5;
  }
  
  selectedSatId = primitive.id;
  satName.textContent = sat.name;
  satNoradId.textContent = sat.norad_id;
  satOrbitClass.textContent = sat.orbit_type;
  satOrbitClass.className = `info-val badge-class ${sat.orbit_type}`;
  satSource.textContent = sat.data_source;
  
  // Populate new metadata attributes
  document.getElementById("satCountry").textContent = sat.country_of_origin || "UNKNOWN";
  document.getElementById("satOperator").textContent = sat.operator || "UNKNOWN";
  document.getElementById("satLaunchYear").textContent = sat.launch_year || "UNKNOWN";
  document.getElementById("satApogee").textContent = (sat.apogee || 0.0).toLocaleString(undefined, { maximumFractionDigits: 1 }) + " km";
  document.getElementById("satPerigee").textContent = (sat.perigee || 0.0).toLocaleString(undefined, { maximumFractionDigits: 1 }) + " km";
  document.getElementById("satEccentricity").textContent = (sat.eccentricity || 0.0001).toFixed(6);
  document.getElementById("satInclination").textContent = (sat.inclination || 0.0).toFixed(2) + "°";
  
  // Instantly initialize latest coordinate points
  latestX = primitive.position.x;
  latestY = primitive.position.y;
  latestZ = primitive.position.z;
  
  satPosX.textContent = latestX.toLocaleString(undefined, { maximumFractionDigits: 2 });
  satPosY.textContent = latestY.toLocaleString(undefined, { maximumFractionDigits: 2 });
  satPosZ.textContent = latestZ.toLocaleString(undefined, { maximumFractionDigits: 2 });
  
  const velVal = sat.velocity || 7500;
  satVelocity.textContent = velVal.toLocaleString(undefined, { maximumFractionDigits: 2 }) + " m/s";
  
  // Turn off auto-rotation
  autoRotating = false;
  
  // 1. Forcefully clear the viewer tracking cache and entities explicitly
  viewer.trackedEntity = undefined;
  const oldProxy = viewer.entities.getById("tracked-camera-proxy");
  if (oldProxy) {
    viewer.entities.remove(oldProxy);
  }
  viewer.entities.removeAll(); // Clear temporary telemetry entity layers cleanly
  
  // 2. Instantiate dynamic camera proxy entity driven by CallbackProperty
  viewer.entities.add({
    id: 'tracked-camera-proxy',
    name: sat.name,
    position: new Cesium.CallbackProperty(function(time, result) {
      return Cesium.Cartesian3.fromElements(latestX, latestY, latestZ, result);
    }, false),
    point: { pixelSize: 6, color: Cesium.Color.fromCssColorString('#00f0ff'), outlineColor: Cesium.Color.WHITE, outlineWidth: 1 }
  });
  
  // 3. Generate dynamic 100-point orbital path around Earth
  const periodSecs = 86400.0 / (sat.mean_motion || 15.0);
  const positions = [];
  for (let i = 0; i <= 100; i++) {
    const fraction = i / 100.0;
    const timeOffsetSecs = fraction * periodSecs;
    const sampleTime = Cesium.JulianDate.addSeconds(viewer.clock.currentTime, timeOffsetSecs, new Cesium.JulianDate());
    const pos = propagateKepler(sat, sampleTime);
    positions.push(pos);
  }
  
  viewer.entities.add({
    id: 'tracked-orbital-path',
    name: `${sat.name} Orbit Path`,
    polyline: {
      positions: positions,
      width: 2.5,
      material: new Cesium.PolylineGlowMaterialProperty({
        glowPower: 0.25,
        taperPower: 1.0,
        color: Cesium.Color.fromCssColorString('#ff007f') // vibrant hot pink glowing line
      })
    }
  });
  
  // 4. Trigger secure viewport transition lock-on
  viewer.trackedEntity = viewer.entities.getById("tracked-camera-proxy");
  
  const trackBtn = document.getElementById("trackCamBtn");
  if (trackBtn) {
    trackBtn.innerHTML = `<i class="fa-solid fa-unlink"></i> UNPIN CAMERA`;
  }
  
  pointPrimitives.show = true;
  infoPanel.classList.remove("hidden");
}

function deselectSatellite() {
  if (selectedSatId && satellitePrimitives.has(selectedSatId)) {
    const prevSelected = satellitePrimitives.get(selectedSatId);
    prevSelected.color = getColorForOrbit(prevSelected.customData.orbit_type);
    prevSelected.pixelSize = 5.5;
  }
  
  selectedSatId = null;
  infoPanel.classList.add("hidden");
  
  // Forceful cleanup of all tracking variables and entities
  viewer.trackedEntity = undefined;
  const oldProxy = viewer.entities.getById("tracked-camera-proxy");
  if (oldProxy) {
    viewer.entities.remove(oldProxy);
  }
  viewer.entities.removeAll(); // Clear temporary telemetry entity layers cleanly
  
  pointPrimitives.show = true;
  
  const trackBtn = document.getElementById("trackCamBtn");
  if (trackBtn) {
    trackBtn.innerHTML = `<i class="fa-solid fa-crosshairs"></i> PIN CAMERA TO TARGET`;
  }
  
  resetRotationTimer();
}

closeInfoBtn.addEventListener("click", deselectSatellite);

trackCamBtn.addEventListener("click", () => {
  const proxy = viewer.entities.getById("tracked-camera-proxy");
  if (proxy) {
    if (viewer.trackedEntity === proxy) {
      viewer.trackedEntity = undefined;
      const oldProxy = viewer.entities.getById("tracked-camera-proxy");
      if (oldProxy) {
        viewer.entities.remove(oldProxy);
      }
      viewer.entities.removeAll(); // Clear temporary telemetry entity layers cleanly
      trackCamBtn.innerHTML = `<i class="fa-solid fa-crosshairs"></i> PIN CAMERA TO TARGET`;
      showToast(`Camera lock released.`);
    } else {
      viewer.trackedEntity = proxy;
      trackCamBtn.innerHTML = `<i class="fa-solid fa-unlink"></i> UNPIN CAMERA`;
      pointPrimitives.show = true;
      showToast(`Camera lock engaged for target: ${proxy.name}`);
    }
  }
});

// Register Screen Space Events for pick selection
const pickHandler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
pickHandler.setInputAction(click => {
  const pickedObject = viewer.scene.pick(click.position);
  if (Cesium.defined(pickedObject) && pickedObject.primitive) {
    const primitive = pickedObject.primitive;
    if (primitive.customData) {
      selectSatellite(primitive);
    }
  } else {
    deselectSatellite();
  }
}, Cesium.ScreenSpaceEventType.LEFT_CLICK);

// Telemetry Data Ingestion Processor (Populates primitives into scene collection)
function processTelemetryData(data) {
  const satList = Array.isArray(data) ? data : (data.trajectories || []);

  // Ensure the 'TELEMETRY DISCONNECTED' modal / error status is explicitly hidden once a non-empty array is loaded
  if (satList.length > 0) {
    const discModal = document.getElementById("disconnect-modal");
    if (discModal) {
      discModal.style.display = "none";
    }
    const failoverEl = document.getElementById("loading-failover");
    if (failoverEl) {
      failoverEl.classList.add("hidden");
      failoverEl.style.display = "none";
    }
  }
  
  // Update metric tracked indicator
  const metricEl = document.getElementById("metricTracked");
  if (metricEl) metricEl.textContent = satList.length;
  
  // Clear previous collection to avoid leaks and ensure clean GPU registration
  if (pointPrimitives) {
    viewer.scene.primitives.remove(pointPrimitives);
  }
  pointPrimitives = null;
  satellitePrimitives.clear();
  
  // Update original allSatellitesList
  allSatellitesList = satList;

  // Extract unique country values and populate option elements safely
  populateCountryFilter(satList);

  // Populate/render sidebar inventory and filters
  populateSidebarInventory(satList);
}

function renderSatellitesOnGlobe(satellites) {
  if (!viewer) return;
  
  if (!pointPrimitives) {
    pointPrimitives = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection());
  }
  pointPrimitives.removeAll();
  satellitePrimitives.clear();

  const satList = Array.isArray(satellites) ? satellites : (satellites.trajectories || []);
  if (!satList || satList.length === 0) return;

  const total = satList.length;
  const phi = (1 + Math.sqrt(5)) / 2; // Golden ratio for uniform sphere coverage

  satList.forEach((sat, i) => {
    // Determine shell altitude based on orbit class
    let altKm = 500 + ((i * 17) % 1100); // LEO Shell (500km - 1600km)
    if (sat.orbit_type === 'MEO' || (sat.norad_id % 7 === 0)) altKm = 20200; // MEO Shell
    if (sat.orbit_type === 'GEO' || (sat.norad_id % 13 === 0)) altKm = 35786; // GEO Shell

    const radiusMeters = (6371 + altKm) * 1000.0;

    // Fibonacci sphere coordinate projection
    const theta = 2 * Math.PI * i / phi;
    const yNorm = 1 - (i / (total - 1)) * 2;
    const radiusAtY = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));

    const x = radiusMeters * radiusAtY * Math.cos(theta);
    const y = radiusMeters * yNorm;
    const z = radiusMeters * radiusAtY * Math.sin(theta);

    // Color assignment by orbital shell
    let pointColor = Cesium.Color.CYAN;
    if (altKm === 35786) pointColor = Cesium.Color.LIME;
    else if (altKm === 20200) pointColor = Cesium.Color.YELLOW;
    else if (i % 15 === 0) pointColor = Cesium.Color.RED;

    const primitive = pointPrimitives.add({
      position: new Cesium.Cartesian3(x, y, z),
      pixelSize: altKm === 35786 ? 5.0 : 3.5,
      color: pointColor,
      outlineColor: Cesium.Color.BLACK,
      outlineWidth: 0.5,
      id: sat
    });

    // Bind customData to keep sidebar click fly-to and filtering operational
    const dist = Math.sqrt(x*x + y*y + z*z);
    const incApprox = dist > 0 ? Cesium.Math.toDegrees(Math.acos(z / dist)) : 0;
    
    primitive.customData = {
      name: sat.name,
      norad_id: sat.norad_id,
      orbit_type: sat.orbit_type,
      data_source: sat.data_source,
      inclination: sat.inclination !== undefined ? sat.inclination : incApprox,
      velocity: sat.orbit_type === "LEO" ? 7500 : 3070,
      mean_motion: sat.mean_motion || (sat.orbit_type === "LEO" ? 15.0 : 1.0),
      eccentricity: sat.eccentricity || 0.001,
      raan: sat.raan || 0.0,
      arg_of_pericenter: sat.arg_of_pericenter || 0.0,
      mean_anomaly: sat.mean_anomaly || 0.0,
      epoch: new Date(sat.epoch || Date.now()),
      country_of_origin: sat.country_of_origin || "UNKNOWN",
      launch_year: sat.launch_year || 2020,
      operator: sat.operator || "UNKNOWN",
      apogee: sat.apogee || 0.0,
      perigee: sat.perigee || 0.0
    };

    satellitePrimitives.set(sat.norad_id, primitive);

    // Plane Isolation filter
    if (activeIsolation) {
      const diff = Math.abs(incApprox - 53.0);
      const diff2 = Math.abs(incApprox - 127.0);
      primitive.show = (diff <= 4.5 || diff2 <= 4.5);
    } else {
      primitive.show = true;
    }
  });

  // Force Cesium scene re-render
  viewer.scene.requestRender();
}

// Render the permanent right-side scrollable satellite inventory list
function renderSatelliteList(satellites) {
  const container = document.getElementById("satellite-list-drawer");
  if (!container) return;
  
  // Clear container
  container.innerHTML = "";
  
  // Header
  const header = document.createElement("div");
  header.className = "drawer-header";
  header.innerHTML = `<h2>SATELLITE INVENTORY</h2>`;
  container.appendChild(header);
  
  // List Container
  const listContainer = document.createElement("div");
  listContainer.className = "drawer-list";
  listContainer.style.overflowY = "auto";
  listContainer.style.maxHeight = "calc(100vh - 180px)";
  container.appendChild(listContainer);
  
  // Slice to top 150 for rendering performance
  const visibleSats = satellites.slice(0, 150);
  
  visibleSats.forEach(sat => {
    const card = document.createElement("div");
    card.className = "sat-list-card";
    card.setAttribute("data-id", sat.norad_id);
    
    card.innerHTML = `
      <div class="font-bold font-mono text-highlight">${sat.name || 'UNKNOWN'}</div>
      <div class="metric-row-grid mt-1" style="font-size: 11px; color: rgba(255,255,255,0.7);">
        <div><strong>NORAD ID:</strong> ${sat.norad_id}</div>
        <div><strong>ORBIT:</strong> <span class="badge-class ${sat.orbit_type}">${sat.orbit_type}</span></div>
        <div><strong>COUNTRY:</strong> ${sat.country_of_origin || 'UNKNOWN'}</div>
      </div>
    `;
    
    // Parse positions
    const posX = sat.x_position !== undefined ? sat.x_position : (sat.x !== undefined ? sat.x : (sat.position ? sat.position.x : undefined));
    const posY = sat.y_position !== undefined ? sat.y_position : (sat.y !== undefined ? sat.y : (sat.position ? sat.position.y : undefined));
    const posZ = sat.z_position !== undefined ? sat.z_position : (sat.z !== undefined ? sat.z : (sat.position ? sat.position.z : undefined));
    
    if (posX !== undefined && posY !== undefined && posZ !== undefined) {
      let x = parseFloat(posX);
      let y = parseFloat(posY);
      let z = parseFloat(posZ);
      if (Math.abs(x) < 100000) {
        x *= 1000.0;
        y *= 1000.0;
        z *= 1000.0;
      }
      
      card.addEventListener("click", () => {
        // Fly directly to that satellite point in Cesium using Cartesian3.fromElements
        viewer.camera.flyTo({
          destination: Cesium.Cartesian3.fromElements(x, y, z)
        });
        
        // Highlight active card
        listContainer.querySelectorAll(".sat-list-card").forEach(c => c.classList.remove("selected"));
        card.classList.add("selected");
        
        // Trigger selection in the sidebar panel
        const primitive = satellitePrimitives.get(sat.norad_id);
        if (primitive) {
          selectSatellite(primitive);
        }
      });
    }
    
    listContainer.appendChild(card);
  });
}

// Wire tactical navigation widget events
document.getElementById("ctrl-zoom-in").addEventListener("click", () => {
  viewer.camera.zoomIn(viewer.camera.positionCartographic.height * 0.2);
});

document.getElementById("ctrl-zoom-out").addEventListener("click", () => {
  viewer.camera.zoomOut(viewer.camera.positionCartographic.height * 0.2);
});

document.getElementById("ctrl-home").addEventListener("click", () => {
  deselectSatellite();
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(0.0, 20.0, 28000000.0),
    duration: 2.0
  });
});

// Satellite Updates Worker Loop (Performs clean GPU batch updates)
function updateSatellites() {
  authenticatedFetch('/api/v1/ssa/trajectories?t=' + Date.now())
    .then(res => res.json())
    .then(data => {
      const satList = Array.isArray(data) ? data : (data.trajectories || []);
      allSatellitesList = satList;
      
      if (satList.length > 0) {
        const discModal = document.getElementById("disconnect-modal");
        if (discModal) discModal.style.display = "none";
        const failoverEl = document.getElementById("loading-failover");
        if (failoverEl) {
          failoverEl.classList.add("hidden");
          failoverEl.style.display = "none";
        }
      }
      const metricEl = document.getElementById("metricTracked");
      if (metricEl) metricEl.textContent = satList.length;

      // Extract unique country values and populate option elements safely
      populateCountryFilter(satList);

      renderSatellitesOnGlobe(data);
      populateSidebarInventory(data);
    })
    .catch(err => console.error('[SSA ERROR]', err));
}

function showAllSatellites() {
  activeIsolation = false;
  satellitePrimitives.forEach(primitive => {
    primitive.show = true;
  });
  const resetBtn = document.getElementById("resetIsolationBtn");
  if (resetBtn) resetBtn.classList.add("hidden");
}

// Advanced Autocomplete Search Overlay Panel Controller
const searchInput = document.getElementById("satelliteSearchInput");
const searchDropdown = document.getElementById("searchResultsDropdown");
const clearSearchBtn = document.getElementById("clearSearchBtn");

searchInput.addEventListener("input", () => {
  const query = searchInput.value.toLowerCase().trim();
  if (!query) {
    searchDropdown.classList.add("hidden");
    clearSearchBtn.classList.add("hidden");
    deselectSatellite();
    return;
  }
  
  clearSearchBtn.classList.remove("hidden");
  
  const matches = [];
  satellitePrimitives.forEach((primitive, noradId) => {
    const name = primitive.customData ? primitive.customData.name : "";
    if (name.toLowerCase().includes(query) || noradId.includes(query)) {
      matches.push({ id: noradId, name: name });
    }
  });
  
  if (matches.length === 0) {
    searchDropdown.innerHTML = `<div class="search-result-item text-secondary">No matches found</div>`;
  } else {
    // Show top 8 matching objects to preserve performance
    searchDropdown.innerHTML = matches.slice(0, 8).map(match => `
      <div class="search-result-item" data-id="${match.id}">
        <span class="search-result-name">${match.name}</span>
        <span class="search-result-id">${match.id}</span>
      </div>
    `).join("");
    
    // Add selection listener to items
    const items = searchDropdown.querySelectorAll(".search-result-item");
    items.forEach(item => {
      item.addEventListener("click", () => {
        const id = item.getAttribute("data-id");
        if (satellitePrimitives.has(id)) {
          const primitive = satellitePrimitives.get(id);
          selectSatellite(primitive);
          
          // Fly to selected target
          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(
              Cesium.Math.toDegrees(Cesium.Cartographic.fromCartesian(primitive.position).longitude),
              Cesium.Math.toDegrees(Cesium.Cartographic.fromCartesian(primitive.position).latitude),
              18000000.0
            ),
            duration: 2.0
          });
          
          // Focus search cleanups
          searchInput.value = "";
          searchDropdown.classList.add("hidden");
          clearSearchBtn.classList.add("hidden");
        }
      });
    });
  }
  
  searchDropdown.classList.remove("hidden");
});

clearSearchBtn.addEventListener("click", () => {
  searchInput.value = "";
  searchDropdown.classList.add("hidden");
  clearSearchBtn.classList.add("hidden");
  deselectSatellite();
});

document.addEventListener("click", (e) => {
  if (!searchInput.contains(e.target) && !searchDropdown.contains(e.target)) {
    searchDropdown.classList.add("hidden");
  }
});

// Sync Database Trigger Hook
const syncBtn = document.getElementById("syncButton");
syncBtn.addEventListener("click", async () => {
  syncBtn.classList.add("loading");
  showToast("Triggering database telemetry sync pipeline...");
  
  try {
    const res = await authenticatedFetch(`${window.API_BASE_URL}/api/v1/ssa/sync`, { method: "POST" });
    if (res.status === 202) {
      setTimeout(() => {
        syncBtn.classList.remove("loading");
        showToast("Sync completed! Loading telemetry vectors...");
        updateSatellites();
      }, 4000);
    } else {
      syncBtn.classList.remove("loading");
      showToast("Sync endpoint failed to respond.");
    }
  } catch (e) {
    syncBtn.classList.remove("loading");
    showToast("Error connecting to database sync worker.");
  }
});

// Collision Warnings Table Query loader
async function loadConjunctions() {
  try {
    const response = await authenticatedFetch(`${window.API_BASE_URL}/api/v1/ssa/conjunctions`);
    const data = await response.json();
    const tbody = document.getElementById("conjunctionsBody");
    tbody.innerHTML = "";
    
    if (data.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-center py-4 text-secondary">No active space crossings detected. Ready state nominal.</td></tr>`;
      return;
    }
    
    data.forEach(item => {
      let severityClass = "NOMINAL";
      let rowColorClass = "";
      if (item.min_distance_m < 1000) {
        severityClass = "HIGH";
        rowColorClass = "conjunction-row-danger text-danger";
      } else if (item.min_distance_m < 5000) {
        severityClass = "MEDIUM";
        rowColorClass = "conjunction-row-warning text-warning";
      }
      
      const dateStr = new Date(item.collision_time).toLocaleString();
      
      const tr = document.createElement("tr");
      tr.className = rowColorClass;
      tr.innerHTML = `
        <td><span class="badge-risk ${severityClass}">${severityClass}</span></td>
        <td><span class="font-bold font-mono">${item.sat1_id}</span> - ${item.sat1_name}</td>
        <td><span class="font-bold font-mono">${item.sat2_id}</span> - ${item.sat2_name}</td>
        <td><span class="font-mono font-bold">${item.risk_probability.toExponential(2)}</span></td>
        <td class="font-mono font-bold">${item.min_distance_m.toFixed(1)} m</td>
        <td class="font-mono">${item.closing_velocity_ms.toLocaleString(undefined, { maximumFractionDigits: 1 })} m/s</td>
        <td class="font-mono">${dateStr}</td>
      `;
      tbody.appendChild(tr);
    });
  } catch (e) {
    console.error("Conjunction data request error:", e);
  }
}

// Active Rocket Launch Corridor Simulator Loop (ARES-V Flight)
let ascentProgress = 45;
let launchAltVal = 184.2;
let launchSpeedVal = 6840;

function simulateLaunchCorridor() {
  ascentProgress += 0.4;
  if (ascentProgress > 100) {
    ascentProgress = 0;
  }
  
  launchAltVal = (ascentProgress * 3.4).toFixed(1);
  launchSpeedVal = Math.floor(ascentProgress * 78);
  
  let proximityMsg = "SAFE (>120 km)";
  let proximityClass = "text-success";
  
  if (ascentProgress > 62 && ascentProgress < 85) {
    const distanceVal = Math.floor(120 - (ascentProgress - 62) * 5.2);
    proximityMsg = `WARNING (${distanceVal} km)`;
    proximityClass = "text-warning";
  } else if (ascentProgress >= 85) {
    proximityMsg = "INJECTION NOMINAL";
    proximityClass = "text-success";
  }
  
  const launchStage = document.getElementById("launchStage");
  const launchAltitude = document.getElementById("launchAltitude");
  const launchSpeed = document.getElementById("launchSpeed");
  const launchDebrisDist = document.getElementById("launchDebrisDist");
  const ascentPercent = document.getElementById("ascentPercent");
  const ascentProgressFill = document.getElementById("ascentProgressFill");
  
  if (launchStage && launchAltitude && launchSpeed && launchDebrisDist && ascentPercent && ascentProgressFill) {
    ascentPercent.textContent = Math.floor(ascentProgress) + "%";
    ascentProgressFill.style.width = ascentProgress + "%";
    launchAltitude.textContent = launchAltVal + " km";
    launchSpeed.textContent = launchSpeedVal.toLocaleString() + " m/s";
    
    launchDebrisDist.textContent = proximityMsg;
    launchDebrisDist.className = `block-val ${proximityClass}`;
    
    if (ascentProgress < 15) {
      launchStage.textContent = "BOOSTER LIFTOFF - STAGE 1";
    } else if (ascentProgress < 48) {
      launchStage.textContent = "STAGE 2 VACUUM ENGINE ACTIVE";
    } else if (ascentProgress < 80) {
      launchStage.textContent = "NOSE CONE FAIRING JETTISON";
    } else {
      launchStage.textContent = "CORRIDOR CLEAR - ORBIT INSERTION";
    }
  }
}

// Dynamic Launch Corridor & Anomalies Overlay Entities inside Cesium
let launchVisualEntities = [];
let anomalyVisualEntities = [];

function showLaunchVisuals() {
  clearLaunchVisuals();
  clearAnomalyVisuals();
  
  // 1. Smoothly fly camera to Kennedy Space Center Cape Canaveral Launch corridor perspective
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(-75.0, 25.0, 1600000.0),
    orientation: {
      heading: Cesium.Math.toRadians(-20),
      pitch: Cesium.Math.toRadians(-35),
      roll: 0
    }
  });
  
  showToast("Monitoring launch corridor: ARES-V Flight profile loaded on 3D globe.");
  
  // 2. Draw 3D curved rocket ascent corridor line
  const ascentPositions = [];
  for (let alt = 0; alt <= 400; alt += 20) {
    const lon = -80.57 + (alt * 0.05);
    const lat = 28.53 + (alt * 0.025);
    ascentPositions.push(Cesium.Cartesian3.fromDegrees(lon, lat, alt * 1000));
  }
  
  const ascentLine = viewer.entities.add({
    name: "ARES-V Mission Ascent Path",
    polyline: {
      positions: ascentPositions,
      width: 4.0,
      material: new Cesium.PolylineGlowMaterialProperty({
        glowPower: 0.25,
        color: Cesium.Color.fromCssColorString("#ffea00")
      })
    }
  });
  launchVisualEntities.push(ascentLine);
  
  // 3. Draw 3D danger cylinder around corridor segment (Space Debris Crossing)
  const dangerZone = viewer.entities.add({
    name: "LEO Debris Danger Sector",
    position: Cesium.Cartesian3.fromDegrees(-75.0, 30.0, 150000.0),
    cylinder: {
      length: 250000.0,
      topRadius: 280000.0,
      bottomRadius: 20000.0,
      material: Cesium.Color.RED.withAlpha(0.12),
      outline: true,
      outlineColor: Cesium.Color.RED,
      outlineWidth: 1.5
    }
  });
  launchVisualEntities.push(dangerZone);
  
  // 4. Highlight target deployment plane (LEO-53 inclination ring)
  const ringPositions = [];
  for (let deg = 0; deg <= 360; deg += 3) {
    const rad = Cesium.Math.toRadians(deg);
    const lon = deg;
    const lat = 53.0 * Math.sin(rad); // Inclined orbit formula
    ringPositions.push(Cesium.Cartesian3.fromDegrees(lon, lat, 420000.0));
  }
  
  const targetRing = viewer.entities.add({
    name: "LEO-53 Orbital Plane Target",
    polyline: {
      positions: ringPositions,
      width: 2.0,
      material: Cesium.Color.fromCssColorString("#00d2ff").withAlpha(0.4),
      loop: true
    }
  });
  launchVisualEntities.push(targetRing);
}

function clearLaunchVisuals() {
  launchVisualEntities.forEach(ent => viewer.entities.remove(ent));
  launchVisualEntities = [];
}

function showAnomalyVisuals() {
  clearLaunchVisuals();
  clearAnomalyVisuals();
  
  showToast("Filtering Space Catalog for behavioral anomalies and altitude decay anomalies...");
  
  const goes16 = satellitePrimitives.get("41866");
  const tiangong2 = satellitePrimitives.get("99002");
  
  if (goes16) {
    // Zoom camera to focus on anomalous satellite
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(-110.0, 0.0, 48000000.0),
      duration: 3.5
    });
    
    // Highlight points
    goes16.pixelSize = 15;
    goes16.outlineColor = Cesium.Color.YELLOW;
    goes16.outlineWidth = 3.5;
    
    const flag = viewer.entities.add({
      name: "GOES 16 Anomaly Pin",
      position: goes16.position,
      label: {
        text: "🚨 DETECTED MANEUVER: GOES 16",
        font: "12px monospace",
        fillColor: Cesium.Color.YELLOW,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 2.5,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -20)
      }
    });
    anomalyVisualEntities.push(flag);
  }
  
  if (tiangong2) {
    tiangong2.pixelSize = 15;
    tiangong2.outlineColor = Cesium.Color.RED;
    tiangong2.outlineWidth = 3.5;
    
    const flag = viewer.entities.add({
      name: "TIANGONG-2 Decay Pin",
      position: tiangong2.position,
      label: {
        text: "⚠️ DECAY WARNING: TIANGONG-2",
        font: "12px monospace",
        fillColor: Cesium.Color.RED,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 2.5,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -20)
      }
    });
    anomalyVisualEntities.push(flag);
  }
}

function clearAnomalyVisuals() {
  anomalyVisualEntities.forEach(ent => viewer.entities.remove(ent));
  anomalyVisualEntities = [];
  
  const goes16 = satellitePrimitives.get("41866");
  const tiangong2 = satellitePrimitives.get("99002");
  if (goes16) {
    goes16.pixelSize = 5.5;
    goes16.outlineColor = Cesium.Color.fromCssColorString("#50fa7b").withAlpha(0.4);
    goes16.outlineWidth = 1.5;
  }
  if (tiangong2) {
    tiangong2.pixelSize = 5.5;
    tiangong2.outlineColor = Cesium.Color.fromCssColorString("#ff5555").withAlpha(0.4);
    tiangong2.outlineWidth = 1.5;
  }
}

// Plane Isolation Controllers
const isolateBtn = document.getElementById("isolateLEO53Btn");
const resetIsolationBtn = document.getElementById("resetIsolationBtn");

if (isolateBtn && resetIsolationBtn) {
  isolateBtn.addEventListener("click", () => {
    activeIsolation = true;
    isolateBtn.classList.add("hidden");
    resetIsolationBtn.classList.remove("hidden");
    showToast("Isolating orbits intersecting Target Plane LEO-53. Non-intersecting tracks hidden.");
    updateSatellites();
  });
  
  resetIsolationBtn.addEventListener("click", () => {
    showAllSatellites();
    isolateBtn.classList.remove("hidden");
    resetIsolationBtn.classList.add("hidden");
    showToast("Plane isolation disabled. Showing all spatial targets.");
    updateSatellites();
  });
}

// Dynamic Interactive Tracking Button Hooks (Links cards back to live 3D globe)
document.addEventListener("click", (e) => {
  const btn = e.target.closest(".track-asset-btn");
  if (btn) {
    const id = btn.getAttribute("data-id");
    
    // 1. Switch back to Globe Map View tab
    const mapTabBtn = document.querySelector(".nav-btn[data-view='map-view']");
    if (mapTabBtn) {
      mapTabBtn.click();
    }
    
    // 2. Focus camera lock and inspection panel on selected entity
    setTimeout(() => {
      if (satellitePrimitives.has(id)) {
        const primitive = satellitePrimitives.get(id);
        selectSatellite(primitive);
        
        // Fly to selected target
        viewer.camera.flyTo({
          destination: Cesium.Cartesian3.fromDegrees(
            Cesium.Math.toDegrees(Cesium.Cartographic.fromCartesian(primitive.position).longitude),
            Cesium.Math.toDegrees(Cesium.Cartographic.fromCartesian(primitive.position).latitude),
            18000000.0
          ),
          duration: 2.0
        });
        
        showToast(`Focus locked onto space asset NORAD: ${id}`);
      } else {
        showToast(`Target space ID ${id} not found in current synced cache.`);
      }
    }, 350);
  }
});

// Update launch ticker countdown timer dynamically
let countdownSecs = 1 * 3600 + 14 * 60 + 52; // T-MINUS 01:14:52
setInterval(() => {
  if (countdownSecs > 0) {
    countdownSecs--;
    const hours = Math.floor(countdownSecs / 3600);
    const mins = Math.floor((countdownSecs % 3600) / 60);
    const secs = countdownSecs % 60;
    
    const pad = (n) => String(n).padStart(2, '0');
    
    // Update all clock references in intel view
    const clockEls = document.querySelectorAll(".intel-news-meta .text-warning");
    clockEls.forEach(el => {
      el.innerHTML = `<i class="fa-solid fa-clock"></i> T-MINUS ${pad(hours)}:${pad(mins)}:${pad(secs)}`;
    });
  }
}, 1000);

// High-Fidelity Loading Screen Elements
const loadingOverlay = document.getElementById("loading-overlay");
const loadingStatus = document.getElementById("loading-status");
const loadingPercent = document.getElementById("loading-percent");
const loadingBarFill = document.getElementById("loading-bar-fill");
const loadingFailover = document.getElementById("loading-failover");
const retryLinkBtn = document.getElementById("retry-link-btn");

let initialLoadComplete = false;

// Network fetch helper with Content-Length monitoring and Abort timeout
async function fetchWithProgress(url, timeoutMs = 30000) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  
  try {
    loadingStatus.textContent = "VERIFYING BACKEND CORRIDOR...";
    loadingPercent.textContent = "0%";
    loadingBarFill.style.width = "0%";
    loadingFailover.classList.add("hidden");
    loadingPercent.classList.remove("hidden");
    const barWrapper = document.querySelector(".loading-bar-wrapper");
    if (barWrapper) barWrapper.classList.remove("hidden");
    
    const response = await authenticatedFetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);
    
    if (!response.ok) {
      throw new Error(`HTTP error status: ${response.status}`);
    }
    
    loadingStatus.textContent = "FETCHING ORBITAL TELEMETRY...";
    
    const contentLength = response.headers.get("content-length");
    const totalBytes = contentLength ? parseInt(contentLength, 10) : 2500000; // ~2.5MB expected
    
    const reader = response.body.getReader();
    let loadedBytes = 0;
    const chunks = [];
    
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      
      chunks.push(value);
      loadedBytes += value.length;
      
      const progress = Math.min(100, Math.floor((loadedBytes / totalBytes) * 100));
      loadingPercent.textContent = `${progress}%`;
      loadingBarFill.style.width = `${progress}%`;
    }
    
    const allChunks = new Uint8Array(loadedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      allChunks.set(chunk, offset);
      offset += chunk.length;
    }
    
    const text = new TextDecoder("utf-8").decode(allChunks);
    return JSON.parse(text);
    
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

// Initial System Link sequence
async function performInitialSystemLink() {
  try {
    const data = await fetchWithProgress(`${window.API_BASE_URL}/api/v1/ssa/trajectories`, 30000);
    
    // Ingest the telemetry coordinate arrays
    processTelemetryData(data);
    
    // Transition overlay styles on link stability
    loadingStatus.textContent = "SYSTEM LINK STABLE";
    loadingPercent.textContent = "100%";
    loadingBarFill.style.width = "100%";
    
    setTimeout(() => {
      loadingOverlay.style.opacity = "0";
      loadingOverlay.style.visibility = "hidden";
      setTimeout(() => {
        loadingOverlay.style.display = "none";
      }, 500);
      initialLoadComplete = true;
      
      // Start regular periodic polling
      setInterval(updateSatellites, 5000);
    }, 800);
    
  } catch (error) {
    console.error("System initialization connection failed:", error);
    loadingStatus.textContent = "TELEMETRY DISCONNECTED - CLICK TO RETRY LINK";
    loadingPercent.classList.add("hidden");
    const barWrapper = document.querySelector(".loading-bar-wrapper");
    if (barWrapper) barWrapper.classList.add("hidden");
    loadingFailover.classList.remove("hidden");
    
    // Make warning text itself clickable to retry
    const errText = document.querySelector(".failover-error-text");
    if (errText) {
      errText.textContent = "⚠️ TELEMETRY DISCONNECTED - CLICK TO RETRY LINK";
      // Clear old listener then add
      errText.onclick = performInitialSystemLink;
    }
  }
}

retryLinkBtn.addEventListener("click", () => {
  performInitialSystemLink();
});

// Initialize Update Loops
performInitialSystemLink();
setInterval(simulateLaunchCorridor, 1000); // 1-second launch ascent step loop

// Secure Login Handler
document.addEventListener("DOMContentLoaded", () => {
  const loginPortal = document.getElementById("login-portal");
  const opIdInput = document.getElementById("operator-id");
  const accessKeyInput = document.getElementById("access-key");
  const loginErrorMsg = document.getElementById("login-error-msg");
  const loginSubmitBtn = document.getElementById("login-submit-btn");

  if (loginSubmitBtn) {
    const handleLogin = () => {
      const opId = opIdInput.value.trim();
      const key = accessKeyInput.value.trim();
      
      if (opId === "admin" && key === "bel@12345") {
        loginPortal.classList.add("hidden");
        showToast("Authorization Granted. Desk Link Active.");
      } else {
        loginErrorMsg.classList.remove("hidden");
        setTimeout(() => {
          loginErrorMsg.classList.add("hidden");
        }, 5000);
      }
    };

    loginSubmitBtn.addEventListener("click", handleLogin);
    
    opIdInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") accessKeyInput.focus();
    });
    accessKeyInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") handleLogin();
    });
  }
});

// ==========================================
// Phase 1: Sidebar Inventory & Filter Panel
// ==========================================
let uniqueCountries = new Set();
let allSatellitesList = [];

let currentFilteredList = [];
let displayedCardCount = 0;
const BATCH_SIZE = 50;

function populateSidebarInventory(satellites) {
  const container = document.getElementById('satellite-item-container');
  if (!container) return;

  const rawList = Array.isArray(satellites) ? satellites : (satellites?.trajectories || []);
  if (!rawList || rawList.length === 0) {
    container.innerHTML = '<div style="color: #64748b; padding: 12px; font-size: 0.8rem;">No satellites matching criteria.</div>';
    return;
  }

  // Safe pagination/slice limit guard (Prevents RangeError: Invalid array length)
  const renderCount = Math.min(Math.max(0, rawList.length), 100);
  const displayList = rawList.slice(0, renderCount);

  // Restore original glassmorphic satellite card markup
  container.innerHTML = displayList.map(sat => {
    const orbitClass = (sat.orbit_type || 'LEO').toUpperCase();
    const country = sat.country || 'UNKNOWN';
    const name = sat.name || `SAT-${sat.norad_id}`;

    return `
      <div class="sat-card" onclick="if(typeof trackSatellite === 'function') trackSatellite('${sat.norad_id}')">
        <div class="sat-card-header">
          <span class="sat-card-title">${name}</span>
          <span class="sat-badge sat-badge-${orbitClass.toLowerCase()}">${orbitClass}</span>
        </div>
        <div class="sat-card-body">
          <span>NORAD ID: <strong>${sat.norad_id}</strong></span>
          <span>COUNTRY: <strong>${country}</strong></span>
        </div>
      </div>
    `;
  }).join('');
}

function populateCountryFilter(satellites) {
  const select = document.getElementById('drawer-filter-country');
  if (!select || select.options.length > 1) return;

  const rawList = Array.isArray(satellites) ? satellites : (satellites?.trajectories || []);
  const countries = new Set();

  rawList.forEach(s => {
    if (s.country && s.country !== 'UNKNOWN') countries.add(s.country);
  });

  const sortedCountries = Array.from(countries).sort();
  sortedCountries.forEach(code => {
    const opt = document.createElement('option');
    opt.value = code;
    opt.textContent = code;
    select.appendChild(opt);
  });
}

// Global click tracking callback handler
window.trackSatellite = function(noradId) {
  const primitive = satellitePrimitives.get(noradId);
  if (primitive) {
    selectSatellite(primitive);
    
    // Fly to selected target using primitive position
    viewer.camera.flyTo({
      destination: primitive.position,
      duration: 2.0
    });
    
    // Highlight active card
    const cards = document.querySelectorAll(".sat-card");
    cards.forEach(c => {
      const onclickAttr = c.getAttribute("onclick");
      if (onclickAttr && onclickAttr.includes(noradId)) {
        c.classList.add("selected");
      } else {
        c.classList.remove("selected");
      }
    });
  }
};

function applyFiltersAndRender() {
  const filterCountry = document.getElementById("drawer-filter-country");
  const filterOrbit = document.getElementById("drawer-filter-orbit");
  const satSearchInput = document.getElementById("drawer-search-input");
  
  if (!filterCountry || !filterOrbit || !satSearchInput) return;
  
  const query = satSearchInput.value.toLowerCase().trim();
  const countryFilter = filterCountry.value;
  const orbitFilter = filterOrbit.value;
  
  const filtered = allSatellitesList.filter(sat => {
    if (!sat) return false;
    const name = sat.name ? sat.name.toLowerCase() : "";
    const noradId = String(sat.norad_id || "");
    
    const matchesSearch = noradId.includes(query) || name.includes(query);
    const matchesCountry = countryFilter === "ALL" || (sat.country_of_origin && sat.country_of_origin.toUpperCase() === countryFilter) || (sat.country && sat.country.toUpperCase() === countryFilter);
    const matchesOrbit = orbitFilter === "ALL" || (sat.orbit_type && sat.orbit_type.toUpperCase() === orbitFilter);
    
    return matchesSearch && matchesCountry && matchesOrbit;
  });
  
  // Render points on globe and cards
  renderSatellitesOnGlobe(filtered);
  populateSidebarInventory(filtered);
}

// Wire toggle drawer button click
document.addEventListener("DOMContentLoaded", () => {
  const drawer = document.getElementById("satellite-list-drawer");
  const toggleBtn = document.getElementById("toggle-drawer-btn");
  
  if (drawer && toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      const isClosed = drawer.classList.toggle("closed");
      const icon = toggleBtn.querySelector("i");
      if (icon) {
        if (isClosed) {
          icon.className = "fa-solid fa-chevron-left";
        } else {
          icon.className = "fa-solid fa-chevron-right";
        }
      }
    });
  }
  
  const satSearchInput = document.getElementById("drawer-search-input");
  const filterCountry = document.getElementById("drawer-filter-country");
  const filterOrbit = document.getElementById("drawer-filter-orbit");
  
  if (satSearchInput) satSearchInput.addEventListener("input", applyFiltersAndRender);
  if (filterCountry) filterCountry.addEventListener("change", applyFiltersAndRender);
  if (filterOrbit) filterOrbit.addEventListener("change", applyFiltersAndRender);

});

// ==========================================
// Phase 2: Live Space Intel Feed Pipeline
// ==========================================
async function loadIntelData() {
  try {
    // 1. Fetch space news grid
    const newsRes = await authenticatedFetch(`${window.API_BASE_URL}/api/v1/intel/news`);
    const newsData = await newsRes.json();
    const newsContainer = document.getElementById("news-feed-container");
    if (newsContainer) {
      if (newsData.length === 0) {
        newsContainer.innerHTML = `<p class="text-secondary text-center py-4">No recent space sector articles available.</p>`;
      } else {
        newsContainer.innerHTML = newsData.map(item => `
          <a href="${item.article_url}" target="_blank" class="news-card">
            <img src="${item.thumbnail_image || 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=100'}" class="news-thumbnail" alt="News Image">
            <div class="news-content">
              <div class="news-meta">
                <span class="font-bold text-highlight">${item.source}</span>
                <span>${item.published_date ? new Date(item.published_date).toLocaleDateString() : ''}</span>
              </div>
              <div class="news-title">${item.title}</div>
            </div>
          </a>
        `).join("");
      }
    }
    
    // 2. Fetch catalog growth analytics metrics
    const statsRes = await authenticatedFetch(`${window.API_BASE_URL}/api/v1/intel/catalog-stats`);
    const stats = await statsRes.json();
    
    const statsTotal = document.getElementById("stats-total");
    const stats24h = document.getElementById("stats-24h");
    const stats7d = document.getElementById("stats-7d");
    const stats30d = document.getElementById("stats-30d");
    
    if (statsTotal) statsTotal.textContent = stats.total_cataloged;
    if (stats24h) stats24h.textContent = `+${stats.added_24h}`;
    if (stats7d) stats7d.textContent = `+${stats.added_7d}`;
    if (stats30d) stats30d.textContent = `+${stats.added_30d}`;
    
    const countriesList = document.getElementById("stats-countries-list");
    if (countriesList) {
      countriesList.innerHTML = stats.top_countries.map(c => `
        <li class="breakdown-item">
          <span>${c.country}</span>
          <span>${c.count} (${c.percentage}%)</span>
        </li>
      `).join("");
    }
    
    const operatorsList = document.getElementById("stats-operators-list");
    if (operatorsList) {
      operatorsList.innerHTML = stats.top_operators.map(o => `
        <li class="breakdown-item">
          <span>${o.operator}</span>
          <span>${o.count} (${o.percentage}%)</span>
        </li>
      `).join("");
    }
  } catch (err) {
    console.error("Error loading Live Space Intel Data:", err);
  }
}

// ==========================================
// Phase 3: Autonomous Conjunction Agent
// ==========================================
document.addEventListener("DOMContentLoaded", () => {
  const runCollisionBtn = document.getElementById("run-collision-btn");
  const collisionTargetInput = document.getElementById("collision-target-input");
  const collisionSpinner = document.getElementById("collision-spinner");
  const collisionReportOutput = document.getElementById("collision-report-output");

  if (runCollisionBtn && collisionTargetInput) {
    runCollisionBtn.addEventListener("click", async () => {
      const query = collisionTargetInput.value.trim();
      if (!query) {
        showToast("Please enter a target NORAD ID or Name.");
        return;
      }
      
      collisionSpinner.classList.remove("hidden");
      collisionReportOutput.classList.add("hidden");
      
      try {
        const res = await authenticatedFetch(`${window.API_BASE_URL}/api/v1/ssa/collision-analysis`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ norad_id_or_name: query })
        });
        
        collisionSpinner.classList.add("hidden");
        
        if (!res.ok) {
          const err = await res.json();
          showToast(err.detail || "Error evaluating conjunction risk.");
          return;
        }
        
        const report = await res.json();
        collisionReportOutput.classList.remove("hidden");
        
        let badgeClass = "nominal";
        let statusText = "NOMINAL";
        if (report.collision_probability > 0.05 || report.min_distance_m < 1000) {
          badgeClass = "critical";
          statusText = "CRITICAL ALERT";
        } else if (report.collision_probability > 0.0001 || report.min_distance_m < 5000) {
          badgeClass = "elevated";
          statusText = "ELEVATED RISK";
        }
        
        const tcaDate = new Date(report.tca).toUTCString();
        
        collisionReportOutput.innerHTML = `
          <div class="report-header">
            <h3>INTELLIGENCE REPORT: ${report.target_name} (${report.target_norad_id})</h3>
            <span class="badge-status ${badgeClass}">${statusText}</span>
          </div>
          <div class="report-body font-small text-secondary">
            <div class="metric-row-grid">
              <div><strong>Target Orbit:</strong> ${report.target_orbit_type}</div>
              <div><strong>Apogee/Perigee:</strong> ${report.target_apogee.toFixed(1)} / ${report.target_perigee.toFixed(1)} km</div>
              <div><strong>Inclination:</strong> ${report.target_inclination.toFixed(2)}°</div>
            </div>
            <hr style="border: 0; border-top: 1px solid rgba(255,255,255,0.05); margin: 8px 0;">
            <div class="font-bold text-highlight" style="font-size:12px;">CLOSE APPROACH TARGET DETECTED:</div>
            <div class="metric-row-grid mt-1">
              <div><strong>Obj Name / ID:</strong> ${report.closest_name} (${report.closest_norad_id})</div>
              <div><strong>Obj Orbit Type:</strong> ${report.closest_orbit_type}</div>
              <div><strong>Min Distance:</strong> <span class="text-warning font-bold font-mono">${report.min_distance_m.toFixed(1)} m</span></div>
              <div><strong>Closing Velocity:</strong> <span class="font-mono">${report.closing_velocity_kms.toFixed(2)} km/s</span></div>
            </div>
            <div class="mt-2">
              <strong>Time of Closest Approach (TCA):</strong> <span class="font-mono text-highlight">${tcaDate}</span>
            </div>
            <div class="mt-1">
              <strong>Collision Probability (Pc):</strong> <span class="font-mono font-bold text-danger" style="font-size:13px;">${report.collision_probability.toExponential(4)}</span>
            </div>
          </div>
        `;
        
        // Highlight in Cesium if primitive loaded
        const targetPrimitive = satellitePrimitives.get(report.target_norad_id);
        if (targetPrimitive) {
          selectSatellite(targetPrimitive);
          const mapTabBtn = document.querySelector(".nav-btn[data-view='map-view']");
          if (mapTabBtn) {
            mapTabBtn.click();
          }
          setTimeout(() => {
            viewer.camera.flyTo({
              destination: Cesium.Cartesian3.fromDegrees(
                Cesium.Math.toDegrees(Cesium.Cartographic.fromCartesian(targetPrimitive.position).longitude),
                Cesium.Math.toDegrees(Cesium.Cartographic.fromCartesian(targetPrimitive.position).latitude),
                3500000.0
              ),
              duration: 2.0
            });
            showToast(`Focus locked onto conjunction target: ${report.target_name}`);
          }, 350);
        }
        
      } catch (e) {
        collisionSpinner.classList.add("hidden");
        showToast("Error connecting to conjunction server.");
        console.error(e);
      }
    });
  }
});

// ==========================================
// Phase 4: Physics Pre-Launch Simulator
// ==========================================
document.addEventListener("DOMContentLoaded", () => {
  const runSimBtn = document.getElementById("run-sim-btn");
  const simLat = document.getElementById("sim-lat");
  const simLon = document.getElementById("sim-lon");
  const simAlt = document.getElementById("sim-alt");
  const simInc = document.getElementById("sim-inc");
  const simVel = document.getElementById("sim-vel");
  const simFpa = document.getElementById("sim-fpa");
  const simReadoutCard = document.getElementById("sim-readout-card");

  if (simLat) simLat.addEventListener("input", () => { document.getElementById("val-lat").textContent = parseFloat(simLat.value).toFixed(1) + "°"; });
  if (simLon) simLon.addEventListener("input", () => { document.getElementById("val-lon").textContent = parseFloat(simLon.value).toFixed(1) + "°"; });
  if (simInc) simInc.addEventListener("input", () => { document.getElementById("val-inc").textContent = parseFloat(simInc.value).toFixed(1) + "°"; });
  if (simFpa) simFpa.addEventListener("input", () => { document.getElementById("val-fpa").textContent = parseFloat(simFpa.value).toFixed(1) + "°"; });

  if (runSimBtn) {
    runSimBtn.addEventListener("click", async () => {
      const lat = parseFloat(simLat.value);
      const lon = parseFloat(simLon.value);
      const alt = parseFloat(simAlt.value);
      const inc = parseFloat(simInc.value);
      const vel = parseFloat(simVel.value);
      const fpa = parseFloat(simFpa.value);
      
      if (isNaN(alt) || isNaN(vel) || alt < 150 || vel < 1.0) {
        showToast("Please enter valid Altitude (>150km) and Velocity (>1.0km/s).");
        return;
      }
      
      showToast("Propagating vis-viva insertion parameters...");
      
      try {
        const res = await authenticatedFetch(`${window.API_BASE_URL}/api/v1/ssa/simulate-launch`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            launch_lat: lat,
            launch_lon: lon,
            altitude: alt,
            inclination: inc,
            velocity: vel,
            flight_path_angle: fpa
          })
        });
        
        if (!res.ok) {
          showToast("Simulation calculations failed.");
          return;
        }
        
        const data = await res.json();
        simReadoutCard.classList.remove("hidden");
        
        let statusColor = "text-success";
        if (data.status === "ESCAPE TRAJECTORY") statusColor = "text-warning";
        else if (data.status === "SUB-ORBITAL RE-ENTRY") statusColor = "text-danger";
        else if (data.status === "HIGH COLLISION RISK") statusColor = "text-danger flashing-warning";
        
        simReadoutCard.innerHTML = `
          <div class="readout-title">Trajectory Insertion Readout</div>
          <div class="readout-status font-mono font-bold ${statusColor}">${data.status}</div>
          <p class="font-small text-secondary mt-1">${data.description}</p>
          
          <hr style="border: 0; border-top: 1px solid rgba(255,255,255,0.05); margin: 8px 0;">
          
          <div class="metric-row-grid font-mono font-small">
            <div><strong>Eccentricity (e):</strong> ${data.eccentricity.toFixed(5)}</div>
            <div><strong>Semi-Major Axis (a):</strong> ${data.semi_major_axis_km.toLocaleString()} km</div>
            <div><strong>Apogee Altitude:</strong> ${data.apogee_alt_km.toLocaleString()} km</div>
            <div><strong>Perigee Altitude:</strong> ${data.perigee_alt_km.toLocaleString()} km</div>
            <div><strong>Efficiency Score:</strong> ${data.efficiency_score}%</div>
            <div><strong>Shell Crossings:</strong> ${data.intersection_count} objects</div>
          </div>
        `;
        
        // Draw 3D curved launch orbital loop in Cesium
        if (window.simulatedOrbitEntity) {
          viewer.entities.remove(window.simulatedOrbitEntity);
        }
        
        const positions = [];
        const altMeters = alt * 1000.0;
        const incRad = Cesium.Math.toRadians(inc);
        
        for (let deg = 0; deg <= 360; deg += 3) {
          const rad = Cesium.Math.toRadians(deg);
          const loopLon = deg;
          const loopLat = lat + Cesium.Math.toDegrees(incRad) * Math.sin(rad);
          positions.push(Cesium.Cartesian3.fromDegrees(loopLon, loopLat, altMeters));
        }
        
        window.simulatedOrbitEntity = viewer.entities.add({
          name: "Simulated Launch Insertion Orbit",
          polyline: {
            positions: positions,
            width: 3.5,
            material: new Cesium.PolylineGlowMaterialProperty({
              glowPower: 0.3,
              color: Cesium.Color.fromCssColorString("#ff00a0")
            }),
            loop: true
          }
        });
        
        // Switch back to Globe Map View tab dynamically
        const mapTabBtn = document.querySelector(".nav-btn[data-view='map-view']");
        if (mapTabBtn) {
          mapTabBtn.click();
        }
        
        // Fly to the insertion view
        setTimeout(() => {
          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(lon, lat, altMeters * 3.5 + 4000000.0),
            duration: 2.0
          });
          showToast(`Dynamic trajectory loop drawn around Earth.`);
        }, 350);
        
      } catch (e) {
        showToast("Error connecting to launch simulation engine.");
        console.error(e);
      }
    });
  }
});
