/**
 * map.js - Leaflet.js Geospatial Map Controller with Vibrant Theming
 * Visualizes PostGIS Polygons for Monitored Regions and Satellite Footprints
 */

let mapInstance = null;
let currentTileLayer = null;
let regionsLayer = null;
let footprintsLayer = null;
let mapboxAccessToken = '';
let currentBasemap = 'mapbox-satellite-streets';

const BASE_LAYERS = {
  'carto-dark': {
    name: 'CartoDB DarkMatter',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    options: {
      maxZoom: 19,
      subdomains: 'abcd',
      attribution: '&copy; <a href="https://carto.com/">CARTO</a>'
    },
    requiresKey: false
  },
  'esri-satellite': {
    name: 'ESRI World Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    options: {
      maxZoom: 19,
      attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics'
    },
    requiresKey: false
  },
  'mapbox-satellite-streets': {
    name: 'Mapbox Satellite Streets',
    url: 'https://api.mapbox.com/styles/v1/mapbox/satellite-streets-v12/tiles/256/{z}/{x}/{y}@2x?access_token={token}',
    options: {
      maxZoom: 22,
      attribution: '&copy; <a href="https://www.mapbox.com/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/">OpenStreetMap</a>'
    },
    requiresKey: true
  },
  'mapbox-satellite': {
    name: 'Mapbox Pure Satellite',
    url: 'https://api.mapbox.com/styles/v1/mapbox/satellite-v9/tiles/256/{z}/{x}/{y}@2x?access_token={token}',
    options: {
      maxZoom: 22,
      attribution: '&copy; <a href="https://www.mapbox.com/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/">OpenStreetMap</a>'
    },
    requiresKey: true
  },
  'mapbox-dark': {
    name: 'Mapbox Dark',
    url: 'https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/256/{z}/{x}/{y}@2x?access_token={token}',
    options: {
      maxZoom: 22,
      attribution: '&copy; <a href="https://www.mapbox.com/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/">OpenStreetMap</a>'
    },
    requiresKey: true
  },
  'mapbox-streets': {
    name: 'Mapbox Streets',
    url: 'https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/256/{z}/{x}/{y}@2x?access_token={token}',
    options: {
      maxZoom: 22,
      attribution: '&copy; <a href="https://www.mapbox.com/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/">OpenStreetMap</a>'
    },
    requiresKey: true
  }
};
const mapDataState = { regions: null, observations: null, errors: [] };

const REGION_COLORS = {
  urban: '#f43f5e',       // Vivid Neon Rose
  forest: '#10b981',      // Lush Emerald
  agriculture: '#fbbf24', // Radiant Golden Amber
  water: '#00f2fe',       // Electric Cyan
  wetland: '#00f2fe',     // Electric Cyan
  default: '#a855f7'      // Cosmic Purple
};

function escapeMapHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function initMap() {
  if (mapInstance) return;

  const mapContainer = document.getElementById('map-container');
  if (!mapContainer) return;

  // Initialize Leaflet map centered over India
  mapInstance = L.map('map-container', {
    zoomControl: true,
    attributionControl: false
  }).setView([22.5937, 78.9629], 5);

  // Apply default basemap
  switchBaseLayer(currentBasemap);

  // Load GeoJSON layers from PostGIS API
  loadRegionsLayer();
  loadFootprintsLayer();

  // Initialize Mapbox configuration
  initMapboxConfig();
}

function switchBaseLayer(layerKey) {
  if (!mapInstance) return;
  const config = BASE_LAYERS[layerKey];
  if (!config) return;

  if (config.requiresKey && (!mapboxAccessToken || !mapboxAccessToken.trim())) {
    alert('Mapbox layers require an Access Token (starts with pk....).\n\nPlease enter your key in the "Mapbox Access Token" box on the right.');
    const input = document.getElementById('mapbox-token-input');
    if (input) {
      input.focus();
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const select = document.getElementById('map-baselayer-select');
    if (select) select.value = currentBasemap;
    return;
  }

  currentBasemap = layerKey;
  const select = document.getElementById('map-baselayer-select');
  if (select && select.value !== layerKey) {
    select.value = layerKey;
  }

  if (currentTileLayer) {
    mapInstance.removeLayer(currentTileLayer);
  }

  let tileUrl = config.url;
  if (config.requiresKey) {
    tileUrl = tileUrl.replace('{token}', encodeURIComponent(mapboxAccessToken.trim()));
  }

  currentTileLayer = L.tileLayer(tileUrl, config.options);
  currentTileLayer.addTo(mapInstance);
  currentTileLayer.bringToBack();
}

async function initMapboxConfig() {
  // 1. Check localStorage
  const storedToken = localStorage.getItem('sat_mapbox_token');
  if (storedToken && storedToken.trim()) {
    mapboxAccessToken = storedToken.trim();
  } else {
    // 2. Fallback to backend /api/config
    try {
      const res = await fetch('/api/config');
      if (res.ok) {
        const data = await res.json();
        if (data.mapbox_token && data.mapbox_token.trim()) {
          mapboxAccessToken = data.mapbox_token.trim();
        }
      }
    } catch (e) {
      // Backend not running
    }
  }

  updateMapboxUIState();

  // If token is configured, auto-switch to Mapbox Satellite Streets
  if (mapboxAccessToken) {
    switchBaseLayer('mapbox-satellite-streets');
  }
}

function saveMapboxToken() {
  const input = document.getElementById('mapbox-token-input');
  if (!input) return;
  const token = input.value.trim();
  if (!token) {
    alert('Please enter your Mapbox access token (starts with pk....)');
    return;
  }

  mapboxAccessToken = token;
  localStorage.setItem('sat_mapbox_token', token);
  updateMapboxUIState();
  switchBaseLayer('mapbox-satellite-streets');
}

function clearMapboxToken() {
  mapboxAccessToken = '';
  localStorage.removeItem('sat_mapbox_token');
  const input = document.getElementById('mapbox-token-input');
  if (input) input.value = '';
  updateMapboxUIState();
  switchBaseLayer('carto-dark');
}

function updateMapboxUIState() {
  const badge = document.getElementById('mapbox-status-badge');
  const clearBtn = document.getElementById('btn-clear-token');
  const tokenMsg = document.getElementById('mapbox-token-msg');
  const input = document.getElementById('mapbox-token-input');

  if (mapboxAccessToken) {
    if (badge) {
      badge.textContent = 'Active';
      badge.style.background = 'rgba(16, 185, 129, 0.2)';
      badge.style.color = '#10b981';
      badge.style.border = '1px solid #10b981';
    }
    if (clearBtn) clearBtn.style.display = 'inline';
    if (tokenMsg) tokenMsg.textContent = 'Token active & saved';
    if (input && !input.value) input.value = mapboxAccessToken;
  } else {
    if (badge) {
      badge.textContent = 'Not Set';
      badge.style.background = 'rgba(255, 255, 255, 0.08)';
      badge.style.color = 'var(--text-dim)';
      badge.style.border = '1px solid rgba(255,255,255,0.1)';
    }
    if (clearBtn) clearBtn.style.display = 'none';
    if (tokenMsg) tokenMsg.textContent = 'Free basemaps active (CartoDB/ESRI)';
    if (input) input.value = '';
  }
}

async function loadRegionsLayer() {
  try {
    const res = await fetch('/api/spatial/regions');
    if (!res.ok) throw new Error('Failed to load regions');
    const geojsonData = await res.json();
    mapDataState.regions = geojsonData.features?.length ?? 0;
    updateMapDataStatus();

    if (regionsLayer && mapInstance) {
      mapInstance.removeLayer(regionsLayer);
    }

    regionsLayer = L.geoJSON(geojsonData, {
      style: (feature) => {
        const type = feature.properties.region_type?.toLowerCase() || 'default';
        const color = REGION_COLORS[type] || REGION_COLORS.default;
        return {
          color: color,
          weight: 3,
          opacity: 0.95,
          fillColor: color,
          fillOpacity: 0.30,
          dashArray: '5, 4'
        };
      },
      onEachFeature: (feature, layer) => {
        const p = feature.properties;
        const type = p.region_type?.toLowerCase() || 'default';
        const signatureColor = REGION_COLORS[type] || REGION_COLORS.default;
        
        layer.on({
          mouseover: (e) => {
            const target = e.target;
            target.setStyle({
              weight: 4.5,
              fillOpacity: 0.55,
              dashArray: ''
            });
            updateRegionDetailCard(p);
          },
          mouseout: (e) => {
            regionsLayer.resetStyle(e.target);
          },
          click: (e) => {
            mapInstance.fitBounds(e.target.getBounds(), { padding: [50, 50], maxZoom: 9 });
            updateRegionDetailCard(p);
            
            // Auto-filter change comparison tab
            const regionSelect = document.getElementById('compare-region-select');
            if (regionSelect) {
              regionSelect.value = p.region_id;
              window.triggerComparison?.();
            }
          }
        });

        layer.bindPopup(`
          <div style="font-family: 'Inter', sans-serif; background: #070c1d; color: #f8fafc; padding: 10px; border-radius: 8px; border: 1px solid ${signatureColor}; box-shadow: 0 4px 20px rgba(0,0,0,0.8);">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
              <strong style="font-size: 14px; color: #ffffff; font-weight: 700;">${p.name}</strong>
              <span style="font-size: 10px; padding: 2px 6px; border-radius: 4px; background: ${signatureColor}22; color: ${signatureColor}; border: 1px solid ${signatureColor}; font-weight: 700; text-transform: uppercase;">
                ${p.region_type}
              </span>
            </div>
            <div style="font-size: 11px; color: #94a3b8; margin-bottom: 8px;">PostGIS Spatial Polygon (EPSG:4326)</div>
            <div style="font-size: 12px; line-height: 1.6; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 6px;">
              <div>• <b>Geodetic Area:</b> <span style="color: #00f2fe; font-weight: 600;">${p.area_sq_km.toLocaleString()} km²</span></div>
              <div>• <b>Observation Passes:</b> <span style="color: #00f5a0; font-weight: 600;">${p.observation_count}</span></div>
              <div>• <b>Historical Change Events:</b> <span style="color: #f43f5e; font-weight: 600;">${p.change_events_count}</span></div>
            </div>
          </div>
        `);
      }
    }).addTo(mapInstance);

    if (regionsLayer.getLayers().length > 0) {
      mapInstance.fitBounds(regionsLayer.getBounds(), { padding: [30, 30], maxZoom: 8 });
    }

  } catch (err) {
    console.error('Error rendering regions layer:', err);
    mapDataState.errors.push('regions');
    updateMapDataStatus();
  }
}

async function loadFootprintsLayer() {
  try {
    const res = await fetch('/api/spatial/observations?limit=100');
    if (!res.ok) throw new Error('Failed to load observation footprints');
    const geojsonData = await res.json();
    const observations = geojsonData.features ?? [];
    mapDataState.observations = observations.length;
    updateMapDataStatus();

    // Sample observations can share one footprint, so draw each unique shape once
    // and expose all of its observation records in the popup.
    const groupedFeatures = new Map();
    observations.forEach((feature) => {
      const geometryKey = JSON.stringify(feature.geometry);
      if (!groupedFeatures.has(geometryKey)) {
        groupedFeatures.set(geometryKey, {
          ...feature,
          properties: { ...feature.properties, observations: [] }
        });
      }
      groupedFeatures.get(geometryKey).properties.observations.push(feature.properties);
    });

    if (footprintsLayer && mapInstance) {
      mapInstance.removeLayer(footprintsLayer);
    }

    footprintsLayer = L.geoJSON({
      type: 'FeatureCollection',
      features: [...groupedFeatures.values()]
    }, {
      style: () => ({
        color: '#00f2fe',
        weight: 1.5,
        opacity: 0.75,
        fillColor: '#0284c7',
        fillOpacity: 0.12,
        dashArray: '3, 3'
      }),
      onEachFeature: (feature, layer) => {
        const p = feature.properties;
        const observationRows = p.observations.map((observation) => `
          <div style="font-size: 11px; line-height: 1.5; color: #cbd5e1; margin-top: 6px;">
            <b>${escapeMapHtml(observation.observation_date)}</b> · ${escapeMapHtml(observation.image_reference)}<br/>
            ${escapeMapHtml(observation.satellite_name)} · ${escapeMapHtml(observation.sensor_name)} (${escapeMapHtml(observation.sensor_type)})<br/>
            Ground resolution: ${escapeMapHtml(observation.resolution_m ?? 'N/A')} m/px
          </div>
        `).join('');
        layer.bindPopup(`
          <div style="font-family: 'Inter', sans-serif; background: #070c1d; color: #f8fafc; padding: 8px; border-radius: 6px; border: 1px solid #00f2fe;">
            <strong style="font-size: 13px; color: #00f2fe;">${escapeMapHtml(p.region_name)}</strong><br/>
            <span style="font-size: 11px; color: #c084fc; font-weight: 600;">${escapeMapHtml(p.observations.length)} satellite observation(s)</span>
            <hr style="margin: 6px 0; border: none; border-top: 1px solid rgba(255,255,255,0.1);"/>
            ${observationRows}
          </div>
        `);
      }
    });

    // Default to enabled
    footprintsLayer.addTo(mapInstance);

  } catch (err) {
    console.error('Error rendering footprints layer:', err);
    mapDataState.errors.push('observations');
    updateMapDataStatus();
  }
}

function updateMapDataStatus() {
  const status = document.getElementById('map-data-status');
  if (!status) return;

  if (mapDataState.errors.length > 0) {
    status.textContent = `Unable to load ${[...new Set(mapDataState.errors)].join(' and ')} map data. Check that the API and database are running.`;
    return;
  }

  if (mapDataState.regions === null || mapDataState.observations === null) {
    status.textContent = 'Loading region boundaries and satellite observations...';
    return;
  }

  if (mapDataState.regions === 0 && mapDataState.observations === 0) {
    status.textContent = 'No map data returned. Load the operational tables with the ETL pipeline.';
    return;
  }

  status.textContent = `Showing ${mapDataState.regions} region(s) and ${mapDataState.observations} satellite observation(s). Click a footprint to inspect its records.`;
}

function toggleFootprints(visible) {
  if (!mapInstance || !footprintsLayer) return;
  if (visible) {
    mapInstance.addLayer(footprintsLayer);
  } else {
    mapInstance.removeLayer(footprintsLayer);
  }
}

function updateRegionDetailCard(p) {
  const container = document.getElementById('selected-region-details');
  if (!container) return;

  const type = p.region_type?.toLowerCase() || 'default';
  const color = REGION_COLORS[type] || REGION_COLORS.default;

  container.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
      <h4 style="font-size: 16px; color: #ffffff; font-weight: 700; font-family: var(--font-heading);">${p.name}</h4>
      <span class="badge ${p.region_type}">${p.region_type}</span>
    </div>
    <div style="color: var(--neon-cyan); font-size: 11px; font-weight: 600; text-transform: uppercase; margin-bottom: 10px;">
      PostGIS GEOMETRY(POLYGON, 4326)
    </div>
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 12px; margin-bottom: 10px;">
      <div style="background: rgba(255,255,255,0.04); padding: 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.08);">
        <span style="color: var(--text-muted); display: block; font-size: 10px; text-transform: uppercase; font-weight: 700;">Surface Area</span>
        <strong style="font-size: 15px; color: #ffffff; font-family: var(--font-heading);">${p.area_sq_km.toLocaleString()} km²</strong>
      </div>
      <div style="background: rgba(255,255,255,0.04); padding: 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.08);">
        <span style="color: var(--text-muted); display: block; font-size: 10px; text-transform: uppercase; font-weight: 700;">Image Passes</span>
        <strong style="font-size: 15px; color: var(--neon-cyan); font-family: var(--font-heading);">${p.observation_count} Swaths</strong>
      </div>
    </div>
    <div style="background: rgba(244, 63, 94, 0.1); border: 1px solid rgba(244, 63, 94, 0.25); padding: 8px 12px; border-radius: 6px; font-size: 11px; color: var(--neon-rose); margin-bottom: 8px;">
      Detected Shift Events: <b>${p.change_events_count} Historical Anomalies</b>
    </div>
    <div style="font-size: 11px; color: var(--text-dim); font-family: var(--font-mono);">
      Centroid: ${p.centroid[0].toFixed(3)}°N, ${p.centroid[1].toFixed(3)}°E
    </div>
  `;
}

// Invalidate size on tab activation
function resizeMap() {
  if (mapInstance) {
    setTimeout(() => mapInstance.invalidateSize(), 200);
  }
}
