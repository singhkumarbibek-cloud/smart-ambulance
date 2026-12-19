/**
 * maps.js — small wrapper around Leaflet (global `L` from /vendor/leaflet.js).
 * Used by the dashboard (location picker + recommendation preview) and the live
 * tracking page. All markers use custom CSS pins so no marker images are needed.
 */
/* global L */

const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

function pinIcon({ kind = "ambulance", label = "A", alt = false, selected = false, moving = false, title = "" }) {
  const size = alt ? 28 : 34;
  const classes = ["map-pin", kind, alt ? "alt" : "", selected ? "selected" : "", moving ? "moving" : ""].filter(Boolean).join(" ");
  return L.divIcon({
    className: "map-pin-wrap",
    html: `<div class="${classes}" title="${String(title).replace(/"/g, "&quot;")}"><span>${label}</span></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size - 4],
  });
}

export class MapView {
  /**
   * @param {HTMLElement|string} target  element or element id
   * @param {{center?:{lat:number,lng:number}, zoom?:number, onClick?:(latlng:{lat:number,lng:number})=>void, interactive?:boolean}} [opts]
   */
  constructor(target, opts = {}) {
    const el = typeof target === "string" ? document.getElementById(target) : target;
    this.el = el;
    const center = opts.center || { lat: 12.9716, lng: 77.5946 };
    this.map = L.map(el, {
      center: [center.lat, center.lng],
      zoom: opts.zoom || 11,
      zoomControl: opts.interactive !== false,
      attributionControl: true,
      dragging: opts.interactive !== false,
      scrollWheelZoom: opts.interactive !== false,
      doubleClickZoom: opts.interactive !== false,
    });
    L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(this.map);
    this.layers = {};
    this.markers = {};
    if (opts.onClick) this.map.on("click", (e) => opts.onClick({ lat: e.latlng.lat, lng: e.latlng.lng }));

    // Leaflet needs a size refresh when the container becomes visible / resizes.
    this._resize = () => this.map.invalidateSize();
    this._timer = setTimeout(this._resize, 80);
    window.addEventListener("resize", this._resize);
    if (typeof ResizeObserver !== "undefined") {
      this._observer = new ResizeObserver(() => this.map.invalidateSize());
      this._observer.observe(el);
    }
  }

  /** Fit the map to a list of {lat,lng} points. */
  fitPoints(points, { padding = [36, 36], maxZoom = 15 } = {}) {
    const valid = (points || []).filter((p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)));
    if (valid.length === 0) return;
    if (valid.length === 1) {
      this.map.setView([valid[0].lat, valid[0].lng], Math.min(maxZoom, 13));
      return;
    }
    const bounds = L.latLngBounds(valid.map((p) => [p.lat, p.lng]));
    this.map.fitBounds(bounds, { padding, maxZoom });
  }

  /** Add or update a marker. */
  setMarker(key, lat, lng, opts = {}) {
    if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return null;
    const existing = this.markers[key];
    if (existing) {
      existing.setLatLng([lat, lng]);
      if (opts.iconOptions) existing.setIcon(pinIcon(opts.iconOptions));
      if (opts.zIndexOffset !== undefined) existing.setZIndexOffset(opts.zIndexOffset);
      if (opts.popup) existing.setPopupContent(opts.popup);
      return existing;
    }
    const marker = L.marker([lat, lng], {
      icon: pinIcon(opts.iconOptions || {}),
      zIndexOffset: opts.zIndexOffset || 0,
      interactive: opts.interactive !== false,
      keyboard: false,
    }).addTo(this.map);
    if (opts.popup) marker.bindPopup(opts.popup);
    if (opts.onClick) marker.on("click", opts.onClick);
    this.markers[key] = marker;
    return marker;
  }

  removeMarker(key) {
    const marker = this.markers[key];
    if (marker) {
      this.map.removeLayer(marker);
      delete this.markers[key];
    }
  }

  /** Draw (or replace) a polyline layer under `key`. */
  setLine(key, points, { color = "#dc2626", weight = 5, opacity = 0.9, dashArray = null } = {}) {
    this.removeLine(key);
    const valid = (points || []).filter((p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)));
    if (valid.length < 2) return null;
    const line = L.polyline(valid.map((p) => [p.lat, p.lng]), {
      color, weight, opacity, dashArray, lineCap: "round", lineJoin: "round",
    }).addTo(this.map);
    this.layers[key] = line;
    return line;
  }

  removeLine(key) {
    if (this.layers[key]) {
      this.map.removeLayer(this.layers[key]);
      delete this.layers[key];
    }
  }

  /** Remove all markers and lines created by this view. */
  clear() {
    Object.keys(this.markers).forEach((k) => this.removeMarker(k));
    Object.keys(this.layers).forEach((k) => this.removeLine(k));
  }

  invalidate() {
    this.map.invalidateSize();
  }

  destroy() {
    clearTimeout(this._timer);
    window.removeEventListener("resize", this._resize);
    if (this._observer) this._observer.disconnect();
    if (this.map) this.map.remove();
    this.markers = {};
    this.layers = {};
  }
}

/* ------------------------------ Shared colours ---------------------------- */

export const MAP_COLORS = {
  patient: "#dc2626",
  ambulance: "#ea580c",
  hospital: "#1d4ed8",
  altAmbulance: "#fb923c",
  altHospital: "#60a5fa",
  toPatient: "#dc2626",
  toHospital: "#1d4ed8",
};

/** Marker labels: A (ambulance) / H (hospital) / P (patient). */
export const KIND_LABEL = { patient: "P", ambulance: "A", hospital: "H" };
