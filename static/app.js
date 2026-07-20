// Environment Configuration (Dynamic Base URL)
window.API_BASE_URL = window.location.origin;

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

// Tick listener to recalculate point positions dynamically on clock update (SGP4 Timeline scrub support)
let lastClockTimeStr = "";
viewer.clock.onTick.addEventListener((clock) => {
  const timeStr = clock.currentTime.toString();
  if (timeStr === lastClockTimeStr) return; // Skip if clock didn't change (reduces frame lag)
  lastClockTimeStr = timeStr;
  
  const julianTime = clock.currentTime;
  satellitePrimitives.forEach(primitive => {
    const sat = primitive.customData;
    if (!sat) return;
    
    const pos = propagateKepler(sat, julianTime);
    primitive.position = pos;
    
    // Dynamically feed CallbackProperty for camera tracking proxy
    if (selectedSatId === primitive.id) {
      latestX = pos.x;
      latestY = pos.y;
      latestZ = pos.z;
      
      // Dynamic blinking hot-pink/cyan visual state for active target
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
    prevSelected.pixelSize = 3.5;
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
    prevSelected.pixelSize = 3.5;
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
  if (!data || !Array.isArray(data)) return;
  
  // Update metric tracked indicator
  const metricEl = document.getElementById("metricTracked");
  if (metricEl) metricEl.textContent = data.length;
  
  // Clear previous collection to avoid leaks and ensure clean GPU registration
  if (pointPrimitives) {
    viewer.scene.primitives.remove(pointPrimitives);
  }
  pointPrimitives = new Cesium.PointPrimitiveCollection();
  satellitePrimitives.clear();
  
  data.forEach(sat => {
    if (!sat) return;
    
    const posX = sat.x_position !== undefined ? sat.x_position : (sat.x !== undefined ? sat.x : (sat.position ? sat.position.x : undefined));
    const posY = sat.y_position !== undefined ? sat.y_position : (sat.y !== undefined ? sat.y : (sat.position ? sat.position.y : undefined));
    const posZ = sat.z_position !== undefined ? sat.z_position : (sat.z !== undefined ? sat.z : (sat.position ? sat.position.z : undefined));
    
    if (posX === undefined || posY === undefined || posZ === undefined) {
      return;
    }
    
    const position = new Cesium.Cartesian3(
        parseFloat(posX), 
        parseFloat(posY), 
        parseFloat(posZ)
    );
    
    // Filter invalid boundaries or NaNs
    if (isNaN(position.x) || isNaN(position.y) || isNaN(position.z) || (position.x === 0 && position.y === 0 && position.z === 0)) {
      return;
    }
    
    // Calculate inclination approximation from vectors
    const dist = Math.sqrt(position.x**2 + position.y**2 + position.z**2);
    const incApprox = dist > 0 ? Cesium.Math.toDegrees(Math.acos(position.z / dist)) : 0;
    const orbitColor = getColorForOrbit(sat.orbit_type);
    
    const primitive = pointPrimitives.add({
      id: sat.norad_id,
      position: position,
      color: orbitColor,
      pixelSize: 3.5, // Make them larger and more visible to look like a solid layer
      outlineColor: orbitColor.withAlpha(0.4),
      outlineWidth: 1.5
    });
    
    // Cache detailed elements for JavaScript Kepler propagation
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
  
  // Register the pointPrimitive collection mesh to the active rendering GPU layer outside the loop
  viewer.scene.primitives.add(pointPrimitives);
  
  // Force scene rendering command to prompt the browser to update display canvas immediately
  viewer.scene.requestRender();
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
async function updateSatellites() {
  try {
    const response = await fetch(`${window.API_BASE_URL}/api/v1/ssa/trajectories`);
    const data = await response.json();
    processTelemetryData(data);
  } catch (err) {
    console.error("Error updating satellite telemetry frames:", err);
  }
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
    const res = await fetch(`${window.API_BASE_URL}/api/v1/ssa/sync`, { method: "POST" });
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
    const response = await fetch(`${window.API_BASE_URL}/api/v1/ssa/conjunctions`);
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
    goes16.pixelSize = 3.5;
    goes16.outlineColor = Cesium.Color.fromCssColorString("#50fa7b").withAlpha(0.4);
    goes16.outlineWidth = 1.5;
  }
  if (tiangong2) {
    tiangong2.pixelSize = 3.5;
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
    
    const response = await fetch(url, { signal: controller.signal });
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
