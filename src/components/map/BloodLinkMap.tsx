import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Layers } from 'lucide-react';
import type { BloodFacility, Coordinates } from '../../types/bloodlink';
import { formatDistance } from '../../services/geo';

interface BloodLinkMapProps {
  center: Coordinates;
  zoom?: number;
  userLocation: Coordinates | null;
  facilities: BloodFacility[];
  selectedFacilityId: string | null;
  onSelectFacility: (facility: BloodFacility) => void;
  onClearSelection: () => void;
  onPickMapCenter?: (coords: Coordinates) => void;
  flyTrigger: number;
}

type TileStyle = 'voyager' | 'osm';

const TILE_LAYERS: Record<TileStyle, { url: string; attribution: string; maxZoom: number }> = {
  voyager: {
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
    maxZoom: 20,
  },
  osm: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  },
};

function createBloodDropIcon(isSelected: boolean, isDonationCenter: boolean): L.DivIcon {
  const fillTop = isDonationCenter ? '#f85a68' : '#f03545';
  const fillBottom = isDonationCenter ? '#d92332' : '#a81421';
  const sizeW = isSelected ? 40 : 34;
  const sizeH = isSelected ? 48 : 42;

  return L.divIcon({
    className: 'bl-marker-wrap',
    iconSize: [sizeW, sizeH],
    iconAnchor: [sizeW / 2, sizeH - 2],
    html: `
      <div class="bl-drop-marker ${isDonationCenter ? 'donation' : ''} ${isSelected ? 'selected' : ''}" style="width:${sizeW}px;height:${sizeH}px;">
        <svg viewBox="0 0 36 44" width="${sizeW}" height="${sizeH}" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="drop-${isSelected ? 's' : 'n'}-${isDonationCenter ? 'd' : 'b'}" x1="6" y1="2" x2="30" y2="38" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="${fillTop}" />
              <stop offset="100%" stop-color="${fillBottom}" />
            </linearGradient>
          </defs>
          <path d="M18 2.5C18 2.5 5 16.2 5 25.4C5 32.8 10.8 38.8 18 38.8C25.2 38.8 31 32.8 31 25.4C31 16.2 18 2.5 18 2.5Z"
            fill="url(#drop-${isSelected ? 's' : 'n'}-${isDonationCenter ? 'd' : 'b'})"
            stroke="#FFFFFF"
            stroke-width="2.4"
          />
          ${
            isDonationCenter
              ? `<circle cx="18" cy="25.5" r="5" fill="#FFFFFF" fill-opacity="0.95" />`
              : `<path d="M18 20.5V30.5M13 25.5H23" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round" />`
          }
        </svg>
      </div>
    `,
  });
}

function createHospitalIcon(isSelected: boolean): L.DivIcon {
  const size = isSelected ? 36 : 31;
  return L.divIcon({
    className: 'bl-marker-wrap',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div class="bl-hospital-marker ${isSelected ? 'selected' : ''}" style="width:${size}px;height:${size}px;">H</div>`,
  });
}

function createUserLocationIcon(): L.DivIcon {
  return L.divIcon({
    className: 'bl-marker-wrap',
    iconSize: [36, 36],
    iconAnchor: [18, 18],
    html: `
      <div class="bl-user-marker" title="Your current location">
        <span class="bl-user-pulse"></span>
        <span class="bl-user-dot"></span>
      </div>
    `,
  });
}

function createSearchCenterIcon(): L.DivIcon {
  return L.divIcon({
    className: 'bl-marker-wrap',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    html: `<div class="bl-center-pin" title="Search center"></div>`,
  });
}

export function BloodLinkMap({
  center,
  zoom = 13,
  userLocation,
  facilities,
  selectedFacilityId,
  onSelectFacility,
  onClearSelection,
  onPickMapCenter,
  flyTrigger,
}: BloodLinkMapProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const userLayerRef = useRef<L.LayerGroup | null>(null);
  const [tileStyle, setTileStyle] = useState<TileStyle>('voyager');

  // Keep latest callbacks in refs so Leaflet handlers stay fresh
  const onSelectRef = useRef(onSelectFacility);
  const onClearRef = useRef(onClearSelection);
  const onPickRef = useRef(onPickMapCenter);

  useEffect(() => {
    onSelectRef.current = onSelectFacility;
    onClearRef.current = onClearSelection;
    onPickRef.current = onPickMapCenter;
  }, [onClearSelection, onPickMapCenter, onSelectFacility]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!hostRef.current || mapRef.current) return;

    const map = L.map(hostRef.current, {
      center: [center.lat, center.lng],
      zoom,
      zoomControl: false,
      preferCanvas: true,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const cfg = TILE_LAYERS.voyager;
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);

    markersLayerRef.current = L.layerGroup().addTo(map);
    userLayerRef.current = L.layerGroup().addTo(map);

    map.on('click', () => {
      onClearRef.current();
    });

    map.on('contextmenu', (e: L.LeafletMouseEvent) => {
      if (onPickRef.current) {
        onPickRef.current({ lat: e.latlng.lat, lng: e.latlng.lng });
      }
    });

    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(hostRef.current);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch tile style
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = TILE_LAYERS[tileStyle];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
    tileLayerRef.current.bringToBack();
  }, [tileStyle]);

  // Smooth flyTo when explicitly requested
  useEffect(() => {
    const map = mapRef.current;
    if (!map || flyTrigger === 0) return;
    map.flyTo([center.lat, center.lng], zoom, {
      duration: 0.9,
      easeLinearity: 0.25,
    });
  }, [center.lat, center.lng, flyTrigger, zoom]);

  // Update user location / search center marker
  useEffect(() => {
    const layer = userLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (userLocation) {
      L.marker([userLocation.lat, userLocation.lng], {
        icon: createUserLocationIcon(),
        zIndexOffset: 900,
      })
        .bindTooltip('Your current location', { direction: 'top', offset: [0, -10] })
        .addTo(layer);
    } else {
      L.marker([center.lat, center.lng], {
        icon: createSearchCenterIcon(),
        zIndexOffset: 500,
      })
        .bindTooltip('Search center (right-click map to move)', { direction: 'top', offset: [0, -8] })
        .addTo(layer);
    }
  }, [center.lat, center.lng, userLocation]);

  // Render facility markers
  useEffect(() => {
    const layer = markersLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();

    for (const facility of facilities) {
      const isSelected = facility.id === selectedFacilityId;
      const isHospital = facility.kind === 'hospital';
      const icon = isHospital
        ? createHospitalIcon(isSelected)
        : createBloodDropIcon(isSelected, facility.kind === 'donation_center');

      const marker = L.marker([facility.coords.lat, facility.coords.lng], {
        icon,
        zIndexOffset: isSelected ? 1000 : isHospital ? 200 : 450,
      });

      marker.bindTooltip(
        `<div style="font-weight:700;color:#17243a;font-size:12px;">${escapeHtml(facility.name)}</div>
         <div style="font-size:11px;color:#5b6b82;">${formatDistance(facility.distanceKm)} away · ${
           isHospital ? 'Hospital' : facility.kind === 'blood_bank' ? 'Blood Bank' : 'Donation Center'
         }</div>`,
        { direction: 'top', offset: [0, isHospital ? -14 : -34], opacity: 0.96 },
      );

      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        onSelectRef.current(facility);
        map.panTo([facility.coords.lat, facility.coords.lng], { animate: true, duration: 0.45 });
      });

      marker.addTo(layer);
    }
  }, [facilities, selectedFacilityId]);

  return (
    <>
      <div ref={hostRef} className="leaflet-map-host" aria-label="Interactive BloodLink AI map" />

      {!selectedFacilityId && (
        <div className="map-legend-chip" aria-label="Map marker legend">
          <span className="legend-item">
            <span className="legend-dot red" />
            Blood Bank
          </span>
          <span className="legend-item">
            <span className="legend-dot blue" />
            Hospital
          </span>
          <span className="legend-item">
            <span className="legend-dot navy" />
            {userLocation ? 'You' : 'Search center'}
          </span>
        </div>
      )}

      <button
        type="button"
        className="map-style-toggle"
        onClick={() => setTileStyle((prev) => (prev === 'voyager' ? 'osm' : 'voyager'))}
        title="Switch map layer style"
      >
        <Layers size={14} />
        {tileStyle === 'voyager' ? 'Street Map' : 'Clean Map'}
      </button>
    </>
  );
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
