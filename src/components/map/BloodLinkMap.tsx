import { useEffect, useRef, useState } from 'react';
import { importLibrary, setOptions } from '@googlemaps/js-api-loader';
import {
  Activity,
  AlertTriangle,
  Globe2,
  KeyRound,
  Map,
  MapPin,
  Mountain,
  Navigation,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  ActiveRouteBundle,
  BloodFacility,
  Coordinates,
  EmergencyRequest,
  LiveDeliveryItem,
  PublicDonorMarker,
} from '../../types/bloodlink';
import { buildDirectionsUrl, formatDistance, haversineDistanceKm } from '../../services/geo';

const BROWSER_MAPS_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
const OPTIONAL_MAP_ID = (import.meta.env.VITE_GOOGLE_MAP_ID || '').trim();

let optionsInitialized = false;

const MEDICAL_MAP_STYLES: google.maps.MapTypeStyle[] = [
  { featureType: 'poi.business', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#dbeafe' }] },
];

type MapViewMode = 'roadmap' | 'hybrid' | 'terrain' | 'osm';

function createBloodDropMarkerUrl(
  isSelected: boolean,
  isVerifiedBank: boolean,
  isDonationCenter: boolean,
): string {
  const fillTop = isVerifiedBank ? '#16a34a' : isDonationCenter ? '#fb5664' : '#ef4444';
  const fillBottom = isVerifiedBank ? '#15803d' : isDonationCenter ? '#dc2626' : '#991b1b';
  const ring = isSelected
    ? `<circle cx="22" cy="24" r="19" fill="none" stroke="${isVerifiedBank ? '#16a34a' : '#dc2626'}" stroke-width="3" stroke-opacity="0.45"/>`
    : '';
  const inner = isVerifiedBank
    ? `<path d="M17.5 25.5L20.7 28.7L27 22" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`
    : isDonationCenter
      ? `<circle cx="22" cy="25" r="4.8" fill="#ffffff"/>`
      : `<path d="M22 19.5V30.5M16.5 25H27.5" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>`;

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
    </svg>
  `.trim();
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function createHospitalMarkerUrl(isSelected: boolean): string {
  const size = isSelected ? 40 : 34;
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 40 40" fill="none">
      <rect x="4" y="4" width="32" height="32" rx="11" fill="#1d6fe2" stroke="#ffffff" stroke-width="3"/>
      <path d="M14 13V27M26 13V27M14 20H26" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>
    </svg>
  `.trim();
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function createEmergencyMarkerUrl(): string {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44" fill="none">
      <circle cx="22" cy="22" r="19" fill="#f97316" fill-opacity="0.25"/>
      <circle cx="22" cy="22" r="13" fill="#ea580c" stroke="#ffffff" stroke-width="3"/>
      <path d="M22 15V23.5M22 28.5V29" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>
    </svg>
  `.trim();
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function createDonorMarkerUrl(): string {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36" fill="none">
      <circle cx="18" cy="18" r="14" fill="#7c3aed" stroke="#ffffff" stroke-width="3"/>
      <circle cx="18" cy="14" r="4" fill="#ffffff"/>
      <path d="M11 25C11 21.5 14 19.5 18 19.5C22 19.5 25 21.5 25 25" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/>
    </svg>
  `.trim();
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function createTransportMarkerUrl(): string {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40" fill="none">
      <rect x="4" y="6" width="32" height="28" rx="9" fill="#111827" stroke="#facc15" stroke-width="3"/>
      <path d="M13 20H27M21 14L27 20L21 26" stroke="#facc15" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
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
  emergencyRequests?: EmergencyRequest[];
  donors?: PublicDonorMarker[];
  deliveries?: LiveDeliveryItem[];
  activeRoute?: ActiveRouteBundle | null;
  onSelectRouteIndex?: (idx: number) => void;
  onClearRoute?: () => void;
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
  emergencyRequests = [],
  donors = [],
  deliveries = [],
  activeRoute = null,
  onSelectRouteIndex,
  onClearRoute,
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
  const trafficLayerRef = useRef<google.maps.TrafficLayer | null>(null);
  const facilityMarkersRef = useRef<google.maps.Marker[]>([]);
  const extraMarkersRef = useRef<Array<google.maps.Marker | google.maps.Circle | google.maps.Polyline>>([]);
  const routeLinesRef = useRef<google.maps.Polyline[]>([]);
  const userMarkerRef = useRef<google.maps.Marker | null>(null);

  const [mapsReady, setMapsReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingAreaCenter, setPendingAreaCenter] = useState<Coordinates | null>(null);
  const [mapMode, setMapMode] = useState<MapViewMode>('roadmap');
  const [showTraffic, setShowTraffic] = useState(false);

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

  // Load real Google Maps JavaScript API with Street View, Fullscreen, Terrain, Satellite, OSM & Traffic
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
        setOptions({ key: BROWSER_MAPS_KEY, v: 'weekly' });
        optionsInitialized = true;
      }

      importLibrary('maps')
        .then(() => {
          if (cancelled || !hostRef.current || mapRef.current) return;

          const map = new google.maps.Map(hostRef.current, {
            center: center ?? { lat: 20, lng: 0 },
            zoom: center ? zoom : 2,
            mapId: OPTIONAL_MAP_ID || undefined,
            styles: OPTIONAL_MAP_ID ? undefined : MEDICAL_MAP_STYLES,
            mapTypeControl: false,
            streetViewControl: true,
            streetViewControlOptions: {
              position: google.maps.ControlPosition.RIGHT_BOTTOM,
            },
            fullscreenControl: true,
            fullscreenControlOptions: {
              position: google.maps.ControlPosition.RIGHT_TOP,
            },
            zoomControl: true,
            zoomControlOptions: {
              position: google.maps.ControlPosition.RIGHT_BOTTOM,
            },
            scaleControl: true,
            gestureHandling: 'greedy',
            minZoom: 2,
          });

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

          trafficLayerRef.current = new google.maps.TrafficLayer();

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
            setPendingAreaCenter(haversineDistanceKm(prev, current) >= 2.2 ? current : null);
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

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !center || flyTrigger === 0) return;
    map.panTo(center);
    map.setZoom(zoom);
  }, [center, flyTrigger, zoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapsReady) return;
    map.setMapTypeId(mapMode);
  }, [mapMode, mapsReady]);

  useEffect(() => {
    const map = mapRef.current;
    const traffic = trafficLayerRef.current;
    if (!map || !traffic || !mapsReady) return;
    traffic.setMap(showTraffic ? map : null);
  }, [mapsReady, showTraffic]);

  // Blue user current location marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapsReady) return;
    userMarkerRef.current?.setMap(null);
    userMarkerRef.current = userLocation
      ? new google.maps.Marker({
          map,
          position: userLocation,
          title: 'Your current location',
          zIndex: 950,
          icon: {
            url: createUserMarkerUrl(),
            scaledSize: new google.maps.Size(44, 44),
            anchor: new google.maps.Point(22, 22),
          },
        })
      : null;
  }, [mapsReady, userLocation]);

  // Blood banks (red / green verified) & Hospitals (blue)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapsReady) return;

    facilityMarkersRef.current.forEach((m) => m.setMap(null));
    facilityMarkersRef.current = [];

    for (const facility of facilities) {
      const isSelected = facility.id === selectedFacilityId;
      const isHospital = facility.kind === 'hospital';
      const isVerifiedBank = facility.isRegistered && facility.inventoryState === 'verified';

      const icon: google.maps.Icon = isHospital
        ? {
            url: createHospitalMarkerUrl(isSelected),
            scaledSize: new google.maps.Size(isSelected ? 40 : 32, isSelected ? 40 : 32),
            anchor: new google.maps.Point(isSelected ? 20 : 16, isSelected ? 20 : 16),
          }
        : {
            url: createBloodDropMarkerUrl(
              isSelected,
              isVerifiedBank,
              facility.kind === 'donation_center',
            ),
            scaledSize: new google.maps.Size(isSelected ? 48 : 38, isSelected ? 56 : 45),
            anchor: new google.maps.Point(isSelected ? 24 : 19, isSelected ? 44 : 36),
          };

      const marker = new google.maps.Marker({
        map,
        position: facility.coords,
        title: `${facility.name} (${
          isVerifiedBank
            ? 'Verified blood bank'
            : facility.inventoryState === 'unavailable'
              ? 'Inventory unavailable'
              : 'Not yet registered'
        })`,
        icon,
        zIndex: isSelected ? 1000 : isVerifiedBank ? 820 : isHospital ? 220 : 500,
      });

      marker.addListener('click', () => {
        onSelectRef.current(facility);
        map.panTo(facility.coords);
      });

      facilityMarkersRef.current.push(marker);
    }
  }, [facilities, mapsReady, selectedFacilityId]);

  // Orange emergency request markers, Purple authorized donor markers, & Live transport vehicles
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapsReady) return;

    extraMarkersRef.current.forEach((item) => item.setMap(null));
    extraMarkersRef.current = [];

    for (const req of emergencyRequests) {
      if (req.status !== 'Active' || !req.coords) continue;
      extraMarkersRef.current.push(
        new google.maps.Marker({
          map,
          position: req.coords,
          title: `Emergency ${req.bloodGroup} (${req.unitsNeeded}u) — ${req.hospitalName}`,
          zIndex: 880,
          icon: {
            url: createEmergencyMarkerUrl(),
            scaledSize: new google.maps.Size(38, 38),
            anchor: new google.maps.Point(19, 19),
          },
        }),
      );
    }

    for (const donor of donors) {
      extraMarkersRef.current.push(
        new google.maps.Circle({
          map,
          center: donor.approximateCoords,
          radius: donor.approxRadiusMeters,
          fillColor: '#7c3aed',
          fillOpacity: 0.12,
          strokeColor: '#7c3aed',
          strokeOpacity: 0.45,
          strokeWeight: 1.2,
          clickable: false,
        }),
      );
      extraMarkersRef.current.push(
        new google.maps.Marker({
          map,
          position: donor.approximateCoords,
          title: `Authorized Donor (${donor.bloodGroup}) ~${formatDistance(donor.distanceKm)} (approx. zone)`,
          zIndex: 760,
          icon: {
            url: createDonorMarkerUrl(),
            scaledSize: new google.maps.Size(30, 30),
            anchor: new google.maps.Point(15, 15),
          },
        }),
      );
    }

    for (const dlv of deliveries) {
      if (dlv.currentLat === null || dlv.currentLng === null) continue;
      const pos = { lat: dlv.currentLat, lng: dlv.currentLng };
      extraMarkersRef.current.push(
        new google.maps.Marker({
          map,
          position: pos,
          title: `Live Transport: ${dlv.courierName} (${dlv.status})`,
          zIndex: 980,
          icon: {
            url: createTransportMarkerUrl(),
            scaledSize: new google.maps.Size(36, 36),
            anchor: new google.maps.Point(18, 18),
          },
        }),
      );
      extraMarkersRef.current.push(
        new google.maps.Polyline({
          map,
          path: [pos, { lat: dlv.destLat, lng: dlv.destLng }],
          strokeColor: '#111827',
          strokeOpacity: 0.75,
          strokeWeight: 3,
          geodesic: true,
        }),
      );
    }
  }, [deliveries, donors, emergencyRequests, mapsReady]);

  // Render Google Routes API polylines (primary recommended + alternatives)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapsReady) return;

    routeLinesRef.current.forEach((line) => line.setMap(null));
    routeLinesRef.current = [];

    if (!activeRoute || activeRoute.routes.length === 0) return;

    const bounds = new google.maps.LatLngBounds();
    for (const rt of activeRoute.routes) {
      const isSelected = rt.index === activeRoute.selectedIndex;
      if (rt.coordinates.length < 2) continue;

      const line = new google.maps.Polyline({
        map,
        path: rt.coordinates,
        strokeColor: isSelected ? '#dc2626' : '#2563eb',
        strokeOpacity: isSelected ? 0.94 : 0.5,
        strokeWeight: isSelected ? 6 : 4,
        zIndex: isSelected ? 650 : 400,
      });
      line.addListener('click', () => onSelectRouteIndex?.(rt.index));
      routeLinesRef.current.push(line);

      if (isSelected) {
        rt.coordinates.forEach((pt) => bounds.extend(pt));
      }
    }

    if (!bounds.isEmpty()) {
      map.fitBounds(bounds, { top: 120, right: 60, bottom: 130, left: 60 });
    }
  }, [activeRoute, mapsReady, onSelectRouteIndex]);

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
              : 'Connect Google Maps Platform to activate full live maps'}
          </h2>
          <p>
            {loadError
              ? loadError
              : 'BloodLink AI uses real Google Maps tiles, Street View, Traffic, Places API (New), Routes API, and Geocoding — never hardcoded cities or fake facilities.'}
          </p>
          <div className="setup-steps-box">
            <div>
              <strong>1. Browser key</strong> — set <code>VITE_GOOGLE_MAPS_API_KEY</code> in <code>.env</code> (restrict by HTTP referrer &amp; Maps JavaScript API).
            </div>
            <div>
              <strong>2. Server key</strong> — set <code>GOOGLE_MAPS_SERVER_API_KEY</code> in <code>server/.env</code> (Places API New, Routes API, Geocoding API) + <code>DATABASE_URL</code>.
            </div>
            <div>
              <strong>3. Billing &amp; migration</strong> — enable Cloud Billing alerts and run <code>npm run db:migrate</code> inside <code>server/</code>.
            </div>
          </div>
          <div className="disclaimer-banner" style={{ textAlign: 'left', marginTop: 4 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>Zero fake markers, fake hospitals, or sample stock counts are displayed while keys are unset.</span>
          </div>
        </div>
      </div>
    );
  }

  const selectedRoute = activeRoute?.routes[activeRoute.selectedIndex] ?? null;

  return (
    <>
      <div ref={hostRef} className="google-map-host" aria-label="Google Maps BloodLink AI" />

      {/* Google Maps-style View & Traffic Switcher */}
      <div className="map-view-switcher" role="group" aria-label="Switch map view">
        <button type="button" className={`mv-btn ${mapMode === 'roadmap' ? 'active' : ''}`} onClick={() => setMapMode('roadmap')}>
          <Map size={13} /> Map
        </button>
        <button type="button" className={`mv-btn ${mapMode === 'hybrid' ? 'active' : ''}`} onClick={() => setMapMode('hybrid')}>
          <Globe2 size={13} /> Satellite
        </button>
        <button type="button" className={`mv-btn ${mapMode === 'terrain' ? 'active' : ''}`} onClick={() => setMapMode('terrain')}>
          <Mountain size={13} /> Terrain
        </button>
        <button type="button" className={`mv-btn ${mapMode === 'osm' ? 'active' : ''}`} onClick={() => setMapMode('osm')}>
          <MapPin size={13} /> OSM
        </button>
        <button
          type="button"
          className={`mv-btn ${showTraffic ? 'active' : ''}`}
          onClick={() => setShowTraffic((v) => !v)}
          title="Toggle live Google Traffic layer"
        >
          <Activity size={13} /> Traffic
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
          <RefreshCw size={14} /> Search this area
        </button>
      )}

      {selectedRoute && activeRoute && (
        <div className="route-float-card" role="region" aria-label="Route directions">
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
            <div>
              <div className="fc-badge-row" style={{ marginBottom: 4 }}>
                <span className="badge-pill blood">{selectedRoute.durationText}</span>
                <span className="badge-pill distance">{formatDistance(selectedRoute.distanceKm)}</span>
                {selectedRoute.trafficCondition !== 'UNKNOWN' && (
                  <span
                    className={`badge-pill ${
                      selectedRoute.trafficCondition === 'HEAVY'
                        ? 'blood'
                        : selectedRoute.trafficCondition === 'MODERATE'
                          ? 'warning'
                          : 'success'
                    }`}
                  >
                    Traffic: {selectedRoute.trafficCondition}
                  </span>
                )}
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.86rem', color: 'var(--color-navy)' }}>
                {activeRoute.originLabel} → {activeRoute.destinationLabel}
              </div>
            </div>
            <button type="button" className="fc-close-btn" onClick={onClearRoute} aria-label="Clear route">
              <X size={14} />
            </button>
          </div>

          {activeRoute.routes.length > 1 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              {activeRoute.routes.map((rt) => (
                <button
                  key={rt.index}
                  type="button"
                  className={`filter-chip ${rt.index === activeRoute.selectedIndex ? 'active' : ''}`}
                  style={{ height: 28, fontSize: '0.72rem' }}
                  onClick={() => onSelectRouteIndex?.(rt.index)}
                >
                  {rt.index === activeRoute.fastestIndex ? 'Fastest' : rt.index === activeRoute.shortestIndex ? 'Shortest' : `Alt ${rt.index}`}
                  : {rt.durationText} · {formatDistance(rt.distanceKm)}
                </button>
              ))}
            </div>
          )}

          <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
            <a
              href={buildDirectionsUrl(activeRoute.destination, activeRoute.origin)}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary btn-sm"
            >
              <Navigation size={13} /> Start in Google Maps
            </a>
          </div>
        </div>
      )}

      {!hasSelectedFacility && !activeRoute && (
        <div className="map-legend-chip" aria-label="Map legend">
          <span className="legend-item"><span className="legend-dot red" /> Blood Bank</span>
          <span className="legend-item"><span className="legend-dot green" /> Verified</span>
          <span className="legend-item"><span className="legend-dot blue" /> Hospital</span>
          <span className="legend-item"><span className="legend-dot orange" /> Emergency</span>
          <span className="legend-item"><span className="legend-dot purple" /> Donor</span>
        </div>
      )}
    </>
  );
}
