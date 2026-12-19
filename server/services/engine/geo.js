/**
 * geo.js — distance, ETA and route helpers.
 *
 * Routing strategy (as required by the synopsis / spec):
 *   1. Try the public OSRM API (router.project-osrm.org) for REAL road distance + geometry.
 *   2. If OSRM fails, times out or is offline, fall back to:
 *        road distance = haversine distance * 1.3
 *        ETA minutes   = distance / speed(trafficLevel) * 60
 *
 * Traffic model:
 *   - OSRM durations are free-flow; they are multiplied by a traffic multiplier.
 *   - The fallback uses traffic-dependent average speeds directly.
 *
 * Everything here is pure/side-effect free except the fetch call inside osrmRoute(),
 * which is wrapped in try/catch so callers always receive a usable route.
 */

const ROAD_FACTOR = 1.3; // straight-line -> road distance approximation for the fallback
const EARTH_RADIUS_KM = 6371;

/** Fallback average speeds (km/h) by traffic level. */
const TRAFFIC_SPEED_KMH = { Low: 45, Medium: 32, High: 20 };

/** Multipliers applied on top of OSRM (free-flow) duration by traffic level. */
const TRAFFIC_MULTIPLIER = { Low: 0.85, Medium: 1.0, High: 1.35 };

const OSRM_BASE_URL = process.env.OSRM_BASE_URL || "https://router.project-osrm.org";
const OSRM_TIMEOUT_MS = Number(process.env.OSRM_TIMEOUT_MS) || 2000;

/** Round a number to N decimal places (returns a Number). */
function round(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Great-circle distance between two {lat, lng} points, in kilometres.
 * Uses the Haversine formula.
 */
function haversineKm(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Offline fallback route: straight line scaled by ROAD_FACTOR, ETA from traffic speed.
 * Returns the same shape as the OSRM route so the engines can treat both identically.
 */
function fallbackRoute(from, to, traffic = "Medium") {
  const distanceKm = round(haversineKm(from, to) * ROAD_FACTOR, 2);
  const speed = TRAFFIC_SPEED_KMH[traffic] || TRAFFIC_SPEED_KMH.Medium;
  const durationMin = round((distanceKm / speed) * 60, 2);
  return {
    distanceKm,
    durationMin,
    geometry: [
      { lat: from.lat, lng: from.lng },
      { lat: to.lat, lng: to.lng },
    ],
    source: "fallback",
  };
}

/** Router that always uses the offline fallback (used by evaluation & unit tests). */
async function fallbackRouter(from, to, traffic = "Medium") {
  return fallbackRoute(from, to, traffic);
}

/**
 * Fetch a real road route from the public OSRM demo server.
 * Any failure (offline, timeout, bad response, rate limit) silently falls back
 * to the Haversine x 1.3 model, so the app keeps working without internet routing.
 *
 * @param {{lat:number,lng:number}} from
 * @param {{lat:number,lng:number}} to
 * @param {"Low"|"Medium"|"High"} traffic
 * @param {{baseUrl?:string, timeoutMs?:number}} [options]  (overridable for tests)
 */
async function osrmRoute(from, to, traffic = "Medium", options = {}) {
  const baseUrl = (options.baseUrl || OSRM_BASE_URL).replace(/\/$/, "");
  const timeoutMs = options.timeoutMs || OSRM_TIMEOUT_MS;
  const url =
    `${baseUrl}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}` +
    `?overview=full&geometries=geojson&steps=false`;

  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error(`OSRM HTTP ${response.status}`);
    const data = await response.json();
    const route = data && data.routes && data.routes[0];
    const coords = route && route.geometry && route.geometry.coordinates;
    if (data.code !== "Ok" || !route || !Array.isArray(coords) || coords.length < 2) {
      throw new Error("OSRM returned no usable route");
    }

    const multiplier = TRAFFIC_MULTIPLIER[traffic] || 1;
    return {
      distanceKm: round(route.distance / 1000, 2),
      // OSRM duration is in seconds -> minutes, then traffic-adjusted.
      durationMin: round((route.duration / 60) * multiplier, 2),
      geometry: coords.map(([lng, lat]) => ({ lat: round(lat, 6), lng: round(lng, 6) })),
      source: "osrm",
    };
  } catch (error) {
    // Offline / timeout / invalid response -> deterministic local fallback.
    return fallbackRoute(from, to, traffic);
  }
}

/* ------------------------------------------------------------------ */
/* Small in-memory cache so repeated recommendations during a demo    */
/* do not hammer the public OSRM demo server.                         */
/* ------------------------------------------------------------------ */
const routeCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 600;

function cacheKey(from, to, traffic) {
  const p = (pt) => `${pt.lat.toFixed(4)},${pt.lng.toFixed(4)}`;
  return `${p(from)}->${p(to)}|${traffic}`;
}

/**
 * Default router used by the engines in production:
 * OSRM first (cached), fallback automatically.
 */
async function defaultRouter(from, to, traffic = "Medium") {
  const key = cacheKey(from, to, traffic);
  const cached = routeCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.route;

  const route = await osrmRoute(from, to, traffic);
  routeCache.set(key, { route, expiresAt: Date.now() + CACHE_TTL_MS });
  if (routeCache.size > CACHE_MAX_ENTRIES) {
    // Delete the oldest entry (Map preserves insertion order).
    routeCache.delete(routeCache.keys().next().value);
  }
  return route;
}

/** Total length of a polyline (km) — used only as a safety helper. */
function routeLengthKm(geometry) {
  let total = 0;
  for (let i = 1; i < geometry.length; i += 1) total += haversineKm(geometry[i - 1], geometry[i]);
  return total;
}

/**
 * Interpolate a point at `fraction` (0..1) along a polyline by distance.
 * Used by the live tracking simulator to move the ambulance along its route.
 */
function pointAlongRoute(geometry, fraction) {
  if (!Array.isArray(geometry) || geometry.length === 0) return null;
  if (geometry.length === 1) return { lat: geometry[0].lat, lng: geometry[0].lng };
  if (fraction <= 0) return { lat: geometry[0].lat, lng: geometry[0].lng };
  if (fraction >= 1) {
    const last = geometry[geometry.length - 1];
    return { lat: last.lat, lng: last.lng };
  }

  const segLengths = [];
  let total = 0;
  for (let i = 1; i < geometry.length; i += 1) {
    const d = haversineKm(geometry[i - 1], geometry[i]);
    segLengths.push(d);
    total += d;
  }
  if (total === 0) return { lat: geometry[0].lat, lng: geometry[0].lng };

  let target = fraction * total;
  for (let i = 0; i < segLengths.length; i += 1) {
    if (target <= segLengths[i] || i === segLengths.length - 1) {
      const segFraction = segLengths[i] === 0 ? 0 : Math.min(1, target / segLengths[i]);
      const a = geometry[i];
      const b = geometry[i + 1];
      return {
        lat: round(a.lat + (b.lat - a.lat) * segFraction, 6),
        lng: round(a.lng + (b.lng - a.lng) * segFraction, 6),
      };
    }
    target -= segLengths[i];
  }
  return { lat: geometry[geometry.length - 1].lat, lng: geometry[geometry.length - 1].lng };
}

module.exports = {
  ROAD_FACTOR,
  TRAFFIC_SPEED_KMH,
  TRAFFIC_MULTIPLIER,
  OSRM_TIMEOUT_MS,
  round,
  haversineKm,
  fallbackRoute,
  fallbackRouter,
  osrmRoute,
  defaultRouter,
  routeLengthKm,
  pointAlongRoute,
};
