import { useEffect, useRef, useState } from 'react';
import { importLibrary, setOptions } from '@googlemaps/js-api-loader';
import { AlertTriangle, Globe2, KeyRound, Map, MapPin, RefreshCw, ShieldAlert } from 'lucide-react';
import type { BloodFacility, Coordinates } from '../../types/bloodlink';
import { haversineDistanceKm } from '../../services/geo';

const BROWSER_MAPS_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
const OPTIONAL_MAP_ID = (import.meta.env.VITE_GOOGLE_MAP_ID || '').trim();

let optionsInitialized = false;

const MEDICAL_MAP_STYLES: google.maps.MapTypeStyle[] = [
  { featureType: 'poi.business', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.park', elementType: 'labels.text', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#dbeafe' }] },
  { featureType: 'road.highway', elementType: 'geometry.fill', stylers: [{ color: '#f8fafc' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#e2e8f0' }] },
];

function createBloodDropMarkerUrl(isSelected: boolean, hasVerifiedStock: boolean, isDonationCenter: boolean): string {
  const fillTop = isDonationCenter ? '#fb5664' : '#f03545';
  const fillBottom = isDonationCenter ? '#d92332' : '#9f121e';
  const ring = hasVerifiedStock
    ? `<circle cx="22" cy="24" r="19" fill="none" stroke="#0d9468" stroke-width="3.5" stroke-opacity="0.9"/>`
    : isSelected
      ? `<circle cx="22" cy="24" r="18" fill="none" stroke="#d92332" stroke-width="2.5" stroke-opacity="0.45"/>`
      : '';
  const inner = isDonationCenter
    ? `<circle cx="22" cy="25" r="4.8" fill="#ffffff"/>`
    : `<path d="M22 19.5V30.5M16.5 25H27.5" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>`;
  const verifiedDot = hasVerifiedStock
    ? `<circle cx="33" cy="11" r="6" fill="#0d9468" stroke="#ffffff" stroke-width="2"/>
       <path d="M30.5 11L32.2 12.7L35.7 9.2" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
    : '';

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="44" height="52" viewBox="0 0 44 52" fill="none">
      <defs>
        <linearGradient id="g" x1="10" y1="4" x2="34" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="${fillTop}"/>
          <stop offset="100%" stop-color="${fillBottom}"/>
        </linearGradient>
      </defs>
      ${ring}
      <path d="M22 4C22 4 9 17.5 9 26.2C9 33.4 14.8 39.2 22 39.2C29.2 39.2 35 33.4 35 26.2C35 17.5 22 4 22 4Z"
        fill="url(#g)" stroke="#ffffff" stroke-width="2.6"/>
      ${inner}
      ${verifiedDot}
    </svg>
  `.trim();
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function createHospitalMarkerUrl(isSelected: boolean): string {
  const outer = isSelected ? 40 : 34;
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${outer}" height="${outer}" viewBox="0 0 40 40" fill="none">
      <rect x="4" y="4" width="32" height="32" rx="11" fill="#1d6fe2" stroke="#ffffff" stroke-width="3"/>
      <path d="M14 13V27M26 13V27M14 20H26" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>
    </svg>
  `.trim();
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function createUserMarkerUrl(): string {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44" fill="none">
      <circle cx="22" cy="22" r="18" fill="#1d6fe2" fill-opacity="0.22" stroke="#1d6fe2" stroke-width="1.5" stroke-opacity="0.5"/>
      <circle cx="22" cy="22" r="8.5" fill="#1d6fe2" stroke="#ffffff" stroke-width="3.5"/>
    </svg>
  `.trim();
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

interface BloodLinkMapProps {
  center: Coordinates | null;
  zoom: number;
  userLocation: Coordinates | null;
  facilities: BloodFacility[];
  selectedFacilityId: string | null;
  onSelectFacility: (facility: BloodFacility) => void;
  onClearSelection: () => void;
  onSearchThisArea: (center: Coordinates) => void;
  onPickManualLocation?: (coords: Coordinates) => void;
  flyTrigger: number;
  hasSelectedFacility: boolean;
  isPickingRequestLocation?: boolean;
}

export function BloodLinkMap({
  center,
  zoom,
  userLocation,
  facilities,
  selectedFacilityId,
  onSelectFacility,
  onClearSelection,
  onSearchThisArea,
  onPickManualLocation,
  flyTrigger,
  hasSelectedFacility,
  isPickingRequestLocation = false,
}: BloodLinkMapProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const facilityMarkersRef = useRef<google.maps.Marker[]>([]);
  const userMarkerRef = useRef<google.maps.Marker | null>(null);
  const [mapsReady, setMapsReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingAreaCenter, setPendingAreaCenter] = useState<Coordinates | null>(null);
  const [mapMode, setMapMode] = useState<'roadmap' | 'hybrid' | 'satellite' | 'osm'>('roadmap');

  const onSelectRef = useRef(onSelectFacility);
  const onClearRef = useRef(onClearSelection);
  const onPickRef = useRef(onPickManualLocation);
  const isPickingRef = useRef(isPickingRequestLocation);
  const lastSearchCenterRef = useRef<Coordinates | null>(center);

  useEffect(() => {
    onSelectRef.current = onSelectFacility;
    onClearRef.current = onClearSelection;
    onPickRef.current = onPickManualLocation;
    isPickingRef.current = isPickingRequestLocation;
  }, [isPickingRequestLocation, onClearSelection, onPickManualLocation, onSelectFacility]);

  useEffect(() => {
    lastSearchCenterRef.current = center;
  }, [center]);

  // Load real Google Maps JavaScript API
  useEffect(() => {
    if (!BROWSER_MAPS_KEY) return;
    let cancelled = false;

    const win = window as Window & { gm_authFailure?: () => void };
    win.gm_authFailure = () => {
      if (!cancelled) {
        setLoadError(
          'Google Maps rejected this API key. Check HTTP referrer restrictions, billing status, and Maps JavaScript API enablement in Google Cloud Console.',
        );
      }
    };

    try {
      if (!optionsInitialized) {
        setOptions({
          key: BROWSER_MAPS_KEY,
          v: 'weekly',
        });
        optionsInitialized = true;
      }

      importLibrary('maps')
        .then(() => {
          if (cancelled || !hostRef.current || mapRef.current) return;

          const initialCenter = center ?? { lat: 20, lng: 0 };
          const map = new google.maps.Map(hostRef.current, {
            center: initialCenter,
            zoom: center ? zoom : 2,
            mapId: OPTIONAL_MAP_ID || undefined,
            styles: OPTIONAL_MAP_ID ? undefined : MEDICAL_MAP_STYLES,
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: false,
            zoomControl: true,
            zoomControlOptions: {
              position: google.maps.ControlPosition.RIGHT_BOTTOM,
            },
            gestureHandling: 'greedy',
            minZoom: 2,
          });

          // Register OpenStreetMap tiles as a switchable map layer
          const osmMapType = new google.maps.ImageMapType({
            getTileUrl: (coord, z) => {
              if (!coord || z < 0) return '';
              const maxTile = 1 << z;
              if (coord.y < 0 || coord.y >= maxTile) return '';
              const x = ((coord.x % maxTile) + maxTile) % maxTile;
              return `https://tile.openstreetmap.org/${z}/${x}/${coord.y}.png`;
            },
            tileSize: new google.maps.Size(256, 256),
            name: 'OpenStreetMap',
            maxZoom: 19,
          });
          map.mapTypes.set('osm', osmMapType);

          map.addListener('click', (e: google.maps.MapMouseEvent) => {
            if (isPickingRef.current && e.latLng && onPickRef.current) {
              onPickRef.current({ lat: e.latLng.lat(), lng: e.latLng.lng() });
              return;
            }
            onClearRef.current();
          });

          map.addListener('rightclick', (e: google.maps.MapMouseEvent) => {
            if (e.latLng && onPickRef.current) {
              onPickRef.current({ lat: e.latLng.lat(), lng: e.latLng.lng() });
            }
          });

          map.addListener('idle', () => {
            const c = map.getCenter();
            if (!c) return;
            const current = { lat: c.lat(), lng: c.lng() };
            const prev = lastSearchCenterRef.current;
            if (!prev) return;
            const movedKm = haversineDistanceKm(prev, current);
            if (movedKm >= 2.2) {
              setPendingAreaCenter(current);
            } else {
              setPendingAreaCenter(null);
            }
          });

          mapRef.current = map;
          setMapsReady(true);
        })
        .catch((err) => {
          if (!cancelled) {
            setLoadError(
              err instanceof Error ? err.message : 'Failed to load Google Maps JavaScript API.',
            );
          }
        });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Google Maps initialization failed.');
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pan & zoom smoothly when requested
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !center || flyTrigger === 0) return;
    map.panTo(center);
    map.setZoom(zoom);
  }, [center, flyTrigger, zoom]);

  // Switch between Google Roadmap, Real World Satellite/Hybrid, and OpenStreetMap
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapsReady) return;
    map.setMapTypeId(mapMode);
  }, [mapMode, mapsReady]);

  // Blue user location marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapsReady) return;

    if (userMarkerRef.current) {
      userMarkerRef.current.setMap(null);
      userMarkerRef.current = null;
    }

    if (userLocation) {
      userMarkerRef.current = new google.maps.Marker({
        map,
        position: userLocation,
        title: 'Your current location',
        zIndex: 950,
        icon: {
          url: createUserMarkerUrl(),
          scaledSize: new google.maps.Size(44, 44),
          anchor: new google.maps.Point(22, 22),
        },
      });
    }
  }, [mapsReady, userLocation]);

  // Blood bank (red drop) and hospital (blue medical) markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapsReady) return;

    for (const marker of facilityMarkersRef.current) {
      marker.setMap(null);
    }
    facilityMarkersRef.current = [];

    for (const facility of facilities) {
      const isSelected = facility.id === selectedFacilityId;
      const isHospital = facility.kind === 'hospital';

      const icon: google.maps.Icon = isHospital
        ? {
            url: createHospitalMarkerUrl(isSelected),
            scaledSize: new google.maps.Size(isSelected ? 40 : 32, isSelected ? 40 : 32),
            anchor: new google.maps.Point(isSelected ? 20 : 16, isSelected ? 20 : 16),
          }
        : {
            url: createBloodDropMarkerUrl(
              isSelected,
              facility.hasCompatibleVerifiedStock,
              facility.kind === 'donation_center',
            ),
            scaledSize: new google.maps.Size(isSelected ? 48 : 38, isSelected ? 56 : 45),
            anchor: new google.maps.Point(isSelected ? 24 : 19, isSelected ? 44 : 36),
          };

      const marker = new google.maps.Marker({
        map,
        position: facility.coords,
        title: `${facility.name} (${
          facility.inventoryState === 'verified'
            ? 'Verified stock'
            : facility.inventoryState === 'unavailable'
              ? 'Inventory unavailable'
              : 'Not yet registered'
        })`,
        icon,
        zIndex: isSelected ? 1000 : facility.hasCompatibleVerifiedStock ? 800 : isHospital ? 200 : 500,
      });

      marker.addListener('click', () => {
        onSelectRef.current(facility);
        map.panTo(facility.coords);
      });

      facilityMarkersRef.current.push(marker);
    }
  }, [facilities, mapsReady, selectedFacilityId]);

  if (!BROWSER_MAPS_KEY || loadError) {
    return (
      <div className="map-setup-state">
        <div className="map-setup-card">
          <div className="map-setup-icon">
            {loadError ? <ShieldAlert size={28} /> : <KeyRound size={28} />}
          </div>
          <h2>
            {loadError
              ? 'Google Maps authentication error'
              : 'Connect Google Maps Platform to activate live worldwide discovery'}
          </h2>
          <p>
            {loadError
              ? loadError
              : 'BloodLink AI no longer uses hardcoded cities or mock facilities. Add your restricted Google Maps API keys to start real-time worldwide hospital and blood bank discovery.'}
          </p>

          <div className="setup-steps-box">
            <div>
              <strong>1. Frontend key</strong> — copy <code>.env.example</code> to <code>.env</code> and set{' '}
              <code>VITE_GOOGLE_MAPS_API_KEY</code> (restrict by HTTP referrer &amp; Maps JavaScript API).
            </div>
            <div>
              <strong>2. Backend keys</strong> — copy <code>server/.env.example</code> to{' '}
              <code>server/.env</code> and set <code>GOOGLE_MAPS_SERVER_API_KEY</code> (Places API New,
              Routes API, Geocoding API) plus <code>DATABASE_URL</code> for PostgreSQL.
            </div>
            <div>
              <strong>3. Billing &amp; safety</strong> — enable billing alerts in Google Cloud Console and
              run <code>npm run db:migrate</code> inside <code>server/</code>.
            </div>
          </div>

          <div className="disclaimer-banner" style={{ textAlign: 'left', marginTop: 4 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              No fake blood banks, mock stock numbers, or hardcoded coordinates are shown while
              API keys are unset.
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div ref={hostRef} className="google-map-host" aria-label="Google Maps BloodLink AI" />

      <div className="map-view-switcher" role="group" aria-label="Switch map view">
        <button
          type="button"
          className={`mv-btn ${mapMode === 'roadmap' ? 'active' : ''}`}
          onClick={() => setMapMode('roadmap')}
        >
          <Map size={13} />
          Google
        </button>
        <button
          type="button"
          className={`mv-btn ${mapMode === 'hybrid' ? 'active' : ''}`}
          onClick={() => setMapMode('hybrid')}
        >
          <Globe2 size={13} />
          Satellite
        </button>
        <button
          type="button"
          className={`mv-btn ${mapMode === 'osm' ? 'active' : ''}`}
          onClick={() => setMapMode('osm')}
        >
          <MapPin size={13} />
          OpenStreetMap
        </button>
      </div>

      {pendingAreaCenter && (
        <button
          type="button"
          className="search-area-pill"
          onClick={() => {
            onSearchThisArea(pendingAreaCenter);
            lastSearchCenterRef.current = pendingAreaCenter;
            setPendingAreaCenter(null);
          }}
        >
          <RefreshCw size={14} />
          Search this area
        </button>
      )}

      {!hasSelectedFacility && (
        <div className="map-legend-chip" aria-label="Map legend">
          <span className="legend-item">
            <span className="legend-dot red" />
            Blood Bank
          </span>
          <span className="legend-item">
            <span className="legend-dot green" />
            Verified Stock
          </span>
          <span className="legend-item">
            <span className="legend-dot blue" />
            Hospital
          </span>
          {userLocation && (
            <span className="legend-item">
              <MapPin size={12} color="#1d6fe2" />
              You
            </span>
          )}
        </div>
      )}
    </>
  );
}
