import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Clock,
  Crosshair,
  Droplets,
  ExternalLink,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { BLOOD_GROUPS, type BloodFacility, type BloodGroup, type Coordinates } from '../../types/bloodlink';
import type { InventoryBatch } from '../../types/platform';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');

const FINDER_COMPONENTS = [
  'Whole Blood',
  'PRBC',
  'Platelets',
  'FFP',
  'Cryoprecipitate',
] as const;

type FinderComponent = (typeof FINDER_COMPONENTS)[number];
type AvailabilityLabel = 'Available' | 'Partially Available' | 'Unavailable' | 'Unverified';

interface LocationCandidate {
  placeId: string | null;
  formattedAddress: string;
  lat: number;
  lng: number;
}

interface RealBankItem {
  id: string;
  name: string;
  address: string;
  phone: string | null;
  coords: Coordinates;
  bloodGroup: BloodGroup;
  component: FinderComponent;
  availableUnits: number | null;
  requestedUnits: number;
  availabilityStatus: AvailabilityLabel;
  lastStockUpdatedAt: string | null;
  verified: boolean;
  dataSource: string;
  roadDistanceKm: number | null;
  durationMinutes: number | null;
  durationText: string | null;
  routeStatus: 'available' | 'unavailable';
}

interface OsrmRouteResult {
  distanceKm: number;
  durationMinutes: number;
  steps: string[];
  coordinates: Array<[number, number]>;
  profile: 'driving' | 'walking';
  alternatives: Array<{ distanceKm: number; durationMinutes: number }>;
}

interface BloodBankFinderProps {
  facilities: BloodFacility[];
  batches: InventoryBatch[];
  userCoords: Coordinates | null;
  gpsLabel: string | null;
  isDemo: boolean;
  onRequestDonorNetwork?: () => void;
}

export function BloodBankFinder({
  facilities,
  userCoords,
  gpsLabel,
  onRequestDonorNetwork,
}: BloodBankFinderProps) {
  const [step, setStep] = useState<'select' | 'results' | 'details' | 'navigate'>('select');
  const [selectedGroup, setSelectedGroup] = useState<BloodGroup>('O+');
  const [selectedComponent, setSelectedComponent] = useState<FinderComponent>('Whole Blood');
  const [unitsNeeded, setUnitsNeeded] = useState<number>(2);

  // Strict real location state — NO hardcoded city defaults!
  const [activeCoords, setActiveCoords] = useState<Coordinates | null>(userCoords);
  const [locationText, setLocationText] = useState<string>(gpsLabel || '');
  const [manualQuery, setManualQuery] = useState<string>('');
  const [locCandidates, setLocCandidates] = useState<LocationCandidate[]>([]);
  const [locStatus, setLocStatus] = useState<string>('');
  const [isLocating, setIsLocating] = useState(false);

  // Real discovered banks state (cleared on failed refresh — never silently stale!)
  const [discoveredBanks, setDiscoveredBanks] = useState<RealBankItem[]>([]);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [stockSourceMessage, setStockSourceMessage] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);

  // Sort & Filter controls
  const [sortBy, setSortBy] = useState<'nearest' | 'fastest' | 'highest_stock'>('nearest');
  const [radiusKm, setRadiusKm] = useState<number>(25);
  const [minUnits, setMinUnits] = useState<number>(0);
  const [onlyVerified, setOnlyVerified] = useState(false);

  // Navigation state
  const [activeBankId, setActiveBankId] = useState<string | null>(null);
  const [travelMode, setTravelMode] = useState<'driving' | 'walking'>('driving');
  const [routeResult, setRouteResult] = useState<OsrmRouteResult | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  const runRealDiscovery = async (
    origin: Coordinates,
    radKm = radiusKm,
    bg = selectedGroup,
    comp = selectedComponent,
    units = unitsNeeded,
  ) => {
    setIsDiscovering(true);
    setDiscoveryError(null);
    setStockSourceMessage(null);
    setDiscoveredBanks([]);

    try {
      // 1. Primary: authorized backend endpoint (e-RaktKosh / UHI + PostgreSQL + Google Places + Google Routes Matrix)
      const res = await fetch(`${API_BASE}/api/bloodbanks/nearby`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat: origin.lat,
          lng: origin.lng,
          radiusKm: radKm,
          bloodGroup: bg,
          component: comp,
          unitsRequested: units,
          verifiedOnly: onlyVerified,
        }),
        signal: AbortSignal.timeout(12000),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          bloodBanks?: Array<{
            id: string;
            name: string;
            address: string;
            phone: string | null;
            lat: number;
            lng: number;
            bloodGroup: BloodGroup;
            component: FinderComponent;
            availableUnits: number | null;
            requestedUnits: number;
            availabilityStatus: AvailabilityLabel;
            lastStockUpdatedAt: string | null;
            verified: boolean;
            dataSource: string;
            roadDistanceKm: number | null;
            durationSeconds: number | null;
            durationText: string | null;
            routeStatus: 'available' | 'unavailable';
          }>;
          lastSyncedAt?: string;
          stockSourceMessage?: string | null;
        };

        const banks: RealBankItem[] = (data.bloodBanks ?? []).map((b) => ({
          id: b.id,
          name: b.name,
          address: b.address,
          phone: b.phone,
          coords: { lat: b.lat, lng: b.lng },
          bloodGroup: b.bloodGroup,
          component: b.component,
          availableUnits: b.availableUnits,
          requestedUnits: b.requestedUnits,
          availabilityStatus: b.availabilityStatus,
          lastStockUpdatedAt: b.lastStockUpdatedAt,
          verified: b.verified,
          dataSource: b.dataSource,
          roadDistanceKm: b.roadDistanceKm,
          durationMinutes: b.durationSeconds ? Math.max(1, Math.round(b.durationSeconds / 60)) : null,
          durationText: b.durationText,
          routeStatus: b.routeStatus,
        }));
        setDiscoveredBanks(banks);
        setLastSyncedAt(data.lastSyncedAt || new Date().toISOString());
        setStockSourceMessage(data.stockSourceMessage || null);
        return;
      }
    } catch {
      // Backend offline — fall through honestly to live OSM Nominatim discovery + real OSRM routing (NO fake stock!)
    }

    // 2. Fallback ONLY for real facility discovery (NEVER fake blood stock!)
    try {
      const livePlaces = facilities.filter((f) => f.kind !== 'hospital');
      let candidates: Array<{ id: string; name: string; address: string; phone: string | null; coords: Coordinates }> =
        livePlaces.map((f) => ({
          id: f.id,
          name: f.name,
          address: f.address || 'Address unavailable',
          phone: f.phone || null,
          coords: f.coords,
        }));

      if (candidates.length === 0) {
        const delta = Math.min(0.9, radKm / 111);
        const viewbox = `${origin.lng - delta},${origin.lat + delta},${origin.lng + delta},${origin.lat - delta}`;
        const nRes = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=20&bounded=1&viewbox=${encodeURIComponent(viewbox)}&q=${encodeURIComponent('blood bank')}`,
          { signal: AbortSignal.timeout(10000) },
        );
        if (nRes.ok) {
          const rows = (await nRes.json()) as Array<{ place_id: number; display_name: string; lat: string; lon: string }>;
          candidates = rows
            .map((r) => ({
              id: `osm-${r.place_id}`,
              name: r.display_name.split(',')[0] || 'Blood Bank',
              address: r.display_name,
              phone: null,
              coords: { lat: Number(r.lat), lng: Number(r.lon) },
            }))
            .filter((c) => Number.isFinite(c.coords.lat) && Number.isFinite(c.coords.lng));
        }
      }

      // Real OSRM Route Matrix for actual road distances & travel times (NO straight-line multipliers!)
      let osrmDists: Array<number | null> = candidates.map(() => null);
      let osrmDurs: Array<number | null> = candidates.map(() => null);
      if (candidates.length > 0) {
        try {
          const slice = candidates.slice(0, 20);
          const coordsStr = [`${origin.lng},${origin.lat}`, ...slice.map((c) => `${c.coords.lng},${c.coords.lat}`)].join(';');
          const tRes = await fetch(
            `https://router.project-osrm.org/table/v1/driving/${coordsStr}?sources=0&annotations=distance,duration`,
            { signal: AbortSignal.timeout(10000) },
          );
          if (tRes.ok) {
            const tData = (await tRes.json()) as {
              distances?: Array<Array<number | null>>;
              durations?: Array<Array<number | null>>;
            };
            const dRow = tData.distances?.[0] ?? [];
            const durRow = tData.durations?.[0] ?? [];
            slice.forEach((_, idx) => {
              osrmDists[idx] = typeof dRow[idx + 1] === 'number' ? Number(((dRow[idx + 1] as number) / 1000).toFixed(2)) : null;
              osrmDurs[idx] = typeof durRow[idx + 1] === 'number' ? Math.max(1, Math.round((durRow[idx + 1] as number) / 60)) : null;
            });
          }
        } catch {
          // Leave route values null — honestly display "Live route calculation unavailable."
        }
      }

      const items: RealBankItem[] = candidates.map((c, idx) => ({
        id: c.id,
        name: c.name,
        address: c.address,
        phone: c.phone,
        coords: c.coords,
        bloodGroup: bg,
        component: comp,
        availableUnits: null,
        requestedUnits: units,
        availabilityStatus: 'Unverified' as const,
        lastStockUpdatedAt: null,
        verified: false,
        dataSource: 'openstreetmap',
        roadDistanceKm: osrmDists[idx],
        durationMinutes: osrmDurs[idx],
        durationText: osrmDurs[idx] !== null ? `${osrmDurs[idx]} min` : null,
        routeStatus: osrmDists[idx] !== null ? ('available' as const) : ('unavailable' as const),
      })).filter((b) => b.roadDistanceKm === null || b.roadDistanceKm <= radKm);

      setDiscoveredBanks(items);
      setLastSyncedAt(new Date().toISOString());
      setStockSourceMessage(
        'Blood stock information unavailable — authorized e-RaktKosh / UHI backend credentials are not connected. Showing real nearby blood banks only (never fabricated stock).',
      );
    } catch {
      setDiscoveryError('Unable to reach real blood bank discovery or routing services.');
    } finally {
      setIsDiscovering(false);
    }
  };

  const detectGps = () => {
    if (!navigator.geolocation) {
      setLocStatus('GPS unavailable in this browser — enter a hospital, area, city, or PIN code manually.');
      return;
    }
    setIsLocating(true);
    setLocStatus('Requesting device GPS permission...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setActiveCoords(coords);
        setLocCandidates([]);
        setLocationText(`${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`);
        setLocStatus('Current GPS location verified.');
        setIsLocating(false);
      },
      () => {
        setIsLocating(false);
        setLocStatus('Location permission denied — enter a hospital name, area, city, or PIN code manually.');
      },
      { enableHighAccuracy: true, timeout: 9000 },
    );
  };

  const handleResolveLocation = async (queryText: string) => {
    const q = queryText.trim();
    if (q.length < 2) {
      setLocStatus('Enter at least 2 characters for the starting location.');
      return;
    }
    setLocStatus(`Resolving "${q}"...`);
    setLocCandidates([]);

    try {
      const bRes = await fetch(`${API_BASE}/api/location/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q }),
        signal: AbortSignal.timeout(8000),
      });
      if (bRes.ok) {
        const data = (await bRes.json()) as { resolved?: LocationCandidate; candidates?: LocationCandidate[]; ambiguous?: boolean };
        const list = data.candidates ?? [];
        if (list.length === 1) {
          setActiveCoords({ lat: list[0].lat, lng: list[0].lng });
          setLocationText(list[0].formattedAddress);
          setLocStatus('Location verified.');
          if (step === 'results') void runRealDiscovery({ lat: list[0].lat, lng: list[0].lng });
          return;
        }
        if (list.length > 1) {
          setLocCandidates(list);
          setLocStatus('Multiple matching locations found — confirm the exact location below.');
          return;
        }
      }
    } catch {
      // Backend offline — fall back to direct Nominatim geocoding (still real coordinates!)
    }

    try {
      const nRes = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`,
        { signal: AbortSignal.timeout(9000) },
      );
      const rows = (await nRes.json()) as Array<{ place_id: number; display_name: string; lat: string; lon: string }>;
      const list: LocationCandidate[] = rows
        .map((r) => ({
          placeId: String(r.place_id),
          formattedAddress: r.display_name,
          lat: Number(r.lat),
          lng: Number(r.lon),
        }))
        .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng));
      if (list.length === 0) {
        setLocStatus('Location coordinates could not be verified.');
        return;
      }
      if (list.length === 1) {
        setActiveCoords({ lat: list[0].lat, lng: list[0].lng });
        setLocationText(list[0].formattedAddress);
        setLocStatus('Location verified via OpenStreetMap.');
        if (step === 'results') void runRealDiscovery({ lat: list[0].lat, lng: list[0].lng });
      } else {
        setLocCandidates(list);
        setLocStatus('Multiple matching locations found — confirm the exact location below.');
      }
    } catch {
      setLocStatus('Geocoding service unavailable.');
    }
  };

  const confirmCandidate = (cand: LocationCandidate) => {
    const coords = { lat: cand.lat, lng: cand.lng };
    setActiveCoords(coords);
    setLocationText(cand.formattedAddress);
    setLocCandidates([]);
    setLocStatus('Confirmed location coordinates.');
    if (step === 'results') {
      void runRealDiscovery(coords);
    }
  };

  const filteredBanks = useMemo(() => {
    const items = discoveredBanks.filter((b) => {
      if (onlyVerified && !b.verified) return false;
      if (minUnits > 0 && (b.availableUnits === null || b.availableUnits < minUnits)) return false;
      return true;
    });

    return [...items].sort((a, b) => {
      if (sortBy === 'highest_stock') return (b.availableUnits ?? -1) - (a.availableUnits ?? -1);
      if (sortBy === 'fastest') return (a.durationMinutes ?? Number.MAX_SAFE_INTEGER) - (b.durationMinutes ?? Number.MAX_SAFE_INTEGER);
      return (a.roadDistanceKm ?? Number.MAX_SAFE_INTEGER) - (b.roadDistanceKm ?? Number.MAX_SAFE_INTEGER);
    });
  }, [discoveredBanks, minUnits, onlyVerified, sortBy]);

  const selectedBank = useMemo(
    () => discoveredBanks.find((b) => b.id === activeBankId) ?? filteredBanks[0] ?? null,
    [activeBankId, discoveredBanks, filteredBanks],
  );

  const computeRoadRoute = async (dest: RealBankItem, mode: 'driving' | 'walking') => {
    if (!activeCoords) {
      setRouteError('Location coordinates could not be verified — set your starting location first.');
      return;
    }
    setRouteLoading(true);
    setRouteError(null);
    setRouteResult(null);

    try {
      const profile = mode === 'walking' ? 'foot' : 'driving';
      const url = `https://router.project-osrm.org/route/v1/${profile}/${activeCoords.lng},${activeCoords.lat};${dest.coords.lng},${dest.coords.lat}?overview=full&geometries=geojson&steps=true&alternatives=true`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      const data = await res.json();
      if (!data?.routes?.length) {
        setRouteError('Live route calculation unavailable.');
        return;
      }
      const primary = data.routes[0];
      const steps: string[] = [];
      for (const leg of primary.legs || []) {
        for (const s of leg.steps || []) {
          const action = `${(s.maneuver?.type || '').replace(/_/g, ' ')} ${s.maneuver?.modifier || ''}`.trim();
          const road = s.name ? ` onto ${s.name}` : '';
          steps.push(`${action || 'Continue'}${road} (${Math.round(s.distance || 0)} m)`);
        }
      }
      setRouteResult({
        distanceKm: Number(((primary.distance || 0) / 1000).toFixed(2)),
        durationMinutes: Math.max(1, Math.round((primary.duration || 0) / 60)),
        steps: steps.slice(0, 16),
        coordinates: primary.geometry?.coordinates || [],
        profile: mode,
        alternatives: data.routes.slice(1).map((r: { distance?: number; duration?: number }) => ({
          distanceKm: Number(((r.distance || 0) / 1000).toFixed(2)),
          durationMinutes: Math.max(1, Math.round((r.duration || 0) / 60)),
        })),
      });
    } catch {
      setRouteError('Live route calculation unavailable.');
    } finally {
      setRouteLoading(false);
    }
  };

  const renderBankCard = (bank: RealBankItem) => {
    const statusCls =
      bank.availabilityStatus === 'Available'
        ? 'bf-badge-best'
        : bank.availabilityStatus === 'Partially Available'
          ? 'bf-badge-partial'
          : 'bf-badge-call';
    return (
      <div key={bank.id} className="bf-bank-card">
        <div className="bf-bank-badges">
          <span className={`bf-badge ${statusCls}`}>{bank.availabilityStatus}</span>
          {bank.verified && (
            <span className="bf-badge bf-badge-verified">
              <BadgeCheck size={11} /> Verified Source ({bank.dataSource})
            </span>
          )}
          <span className="bf-badge bf-badge-dist">
            {bank.roadDistanceKm !== null ? `${bank.roadDistanceKm} km road` : 'Route information unavailable'}
          </span>
        </div>

        <h4 className="bf-bank-title">{bank.name}</h4>
        <div className="ll-muted" style={{ fontSize: '0.78rem' }}>
          <MapPin size={12} style={{ verticalAlign: '-2px' }} /> {bank.address}
        </div>

        <div className="bf-bank-stats">
          <div>
            <span>{bank.bloodGroup} · {bank.component}</span>
            <strong>{bank.availableUnits !== null ? `${bank.availableUnits} / ${bank.requestedUnits} u` : 'Stock unavailable'}</strong>
          </div>
          <div>
            <span>Road Distance</span>
            <strong>{bank.roadDistanceKm !== null ? `${bank.roadDistanceKm} km` : 'Unavailable'}</strong>
          </div>
          <div>
            <span>Est. Driving Time</span>
            <strong>{bank.durationText || 'Unavailable'}</strong>
          </div>
        </div>

        <div className="ll-muted" style={{ fontSize: '0.73rem' }}>
          <Clock size={11} style={{ verticalAlign: '-1px' }} />{' '}
          {bank.lastStockUpdatedAt ? `Stock updated: ${bank.lastStockUpdatedAt}` : 'Last stock update unavailable.'}
          {!bank.phone ? ' · Blood bank contact information unavailable.' : ''}
        </div>

        <div className="bf-bank-actions">
          <button
            type="button"
            className="ll-btn ll-btn-outline"
            onClick={() => {
              setActiveBankId(bank.id);
              setStep('details');
            }}
          >
            View Details
          </button>
          {bank.phone ? (
            <a href={`tel:${bank.phone}`} className="ll-btn ll-btn-outline" style={{ textDecoration: 'none' }}>
              <Phone size={13} /> Call
            </a>
          ) : (
            <button type="button" className="ll-btn ll-btn-outline" disabled>No Phone</button>
          )}
          <button
            type="button"
            className="mp-glossy-btn"
            style={{ padding: '7px 10px', fontSize: '0.78rem' }}
            onClick={() => {
              setActiveBankId(bank.id);
              setStep('navigate');
              void computeRoadRoute(bank, travelMode);
            }}
          >
            <Navigation size={13} /> Get Directions
          </button>
        </div>
      </div>
    );
  };

  // ==================== STEP 1: Blood Selection Screen ====================
  if (step === 'select') {
    return (
      <div className="bf-shell">
        <div className="bf-card">
          <div className="bf-head">
            <div>
              <h3><Droplets size={18} color="#e51b2b" style={{ verticalAlign: '-3px', marginRight: 6 }} />Select Blood Group &amp; Component</h3>
              <p className="bf-sub">Real-time discovery — NO sample blood banks, NO mock stock, NO fabricated distances.</p>
            </div>
          </div>

          <div className="ll-field-label">1. Choose Blood Group</div>
          <div className="bf-bg-grid">
            {BLOOD_GROUPS.map((bg) => (
              <button key={bg} type="button" className={`bf-bg-card ${selectedGroup === bg ? 'selected' : ''}`} onClick={() => setSelectedGroup(bg)}>
                <Droplets size={18} />
                <span>{bg}</span>
              </button>
            ))}
          </div>

          <div style={{ marginTop: 18 }}>
            <div className="ll-field-label">2. Select Blood Component</div>
            <div className="bf-comp-grid" style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}>
              {FINDER_COMPONENTS.map((comp) => (
                <button key={comp} type="button" className={`bf-comp-pill ${selectedComponent === comp ? 'selected' : ''}`} onClick={() => setSelectedComponent(comp)}>
                  {comp === 'PRBC' ? 'PRBC' : comp}
                </button>
              ))}
            </div>
          </div>

          <div style={{ marginTop: 18 }}>
            <div className="ll-field-label">3. Units Required</div>
            <div className="bf-units-row">
              {[1, 2, 3, 4, 5].map((u) => (
                <button key={u} type="button" className={`bf-unit-chip ${unitsNeeded === u ? 'selected' : ''}`} onClick={() => setUnitsNeeded(u)}>{u}</button>
              ))}
              <input type="number" min={1} max={50} className="ll-input" style={{ width: 82 }} value={unitsNeeded} onChange={(e) => setUnitsNeeded(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} />
              <span className="ll-muted">unit(s)</span>
            </div>
          </div>

          <div className="bf-loc-bar" style={{ marginTop: 16 }}>
            <MapPin size={15} />
            <input
              type="text"
              className="ll-input"
              style={{ flex: 1, minWidth: 200 }}
              placeholder="Hospital name, address, locality, city, or PIN code..."
              value={manualQuery}
              onChange={(e) => setManualQuery(e.target.value)}
            />
            <button type="button" className="ll-btn ll-btn-outline" onClick={() => void handleResolveLocation(manualQuery)}>
              <Search size={13} /> Set Location
            </button>
            <button type="button" className="ll-btn ll-btn-outline" onClick={detectGps}>
              <Crosshair size={13} /> {isLocating ? 'Locating...' : 'Use GPS'}
            </button>
          </div>
          {activeCoords && (
            <div className="ll-alert-ok" style={{ marginTop: 8 }}>
              Verified coordinates: <strong>{locationText}</strong> ({activeCoords.lat.toFixed(5)}, {activeCoords.lng.toFixed(5)})
            </div>
          )}
          {locStatus && <div className="ll-muted" style={{ fontSize: '0.76rem', marginTop: 5 }}>{locStatus}</div>}

          {locCandidates.length > 1 && (
            <div className="ll-stack-sm" style={{ marginTop: 10 }}>
              {locCandidates.map((cand) => (
                <button key={`${cand.lat}-${cand.lng}`} type="button" className="ll-btn ll-btn-outline" style={{ justifyContent: 'flex-start', textAlign: 'left' }} onClick={() => confirmCandidate(cand)}>
                  <MapPin size={13} /> {cand.formattedAddress} ({cand.lat.toFixed(4)}, {cand.lng.toFixed(4)})
                </button>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}>
            <button
              type="button"
              className="mp-glossy-btn"
              style={{ padding: '12px 24px', fontSize: '0.92rem' }}
              disabled={!activeCoords}
              onClick={() => {
                if (!activeCoords) return;
                setStep('results');
                void runRealDiscovery(activeCoords);
              }}
            >
              <Sparkles size={16} /> Find Nearby Blood Banks
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== STEP 2: Blood Banks Results ====================
  if (step === 'results') {
    return (
      <div className="bf-shell">
        <div className="bf-card">
          <div className="bf-head">
            <div>
              <h3>Real Blood Banks — {selectedGroup} ({selectedComponent}) · {unitsNeeded} unit(s)</h3>
              <p className="bf-sub">
                From: {locationText || 'Unconfirmed'}{lastSyncedAt ? ` · Last synced: ${new Date(lastSyncedAt).toLocaleTimeString()}` : ''}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="mp-glossy-secondary" onClick={() => activeCoords && void runRealDiscovery(activeCoords)}>
                <RefreshCw size={14} /> Refresh Availability
              </button>
              <button type="button" className="mp-glossy-secondary" onClick={() => setStep('select')}>
                <ArrowLeft size={14} /> Change Selection
              </button>
            </div>
          </div>

          {stockSourceMessage && (
            <div className="ll-alert-warn" style={{ marginBottom: 12 }}>
              <ShieldAlert size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
              {stockSourceMessage}
            </div>
          )}
          {discoveryError && <div className="ll-validation-box" style={{ marginBottom: 12 }}>{discoveryError}</div>}

          <div className="bf-controls-row">
            <select className="ll-input" value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)}>
              <option value="nearest">Sort: Nearest Road Distance</option>
              <option value="fastest">Sort: Fastest Travel Time</option>
              <option value="highest_stock">Sort: Highest Available Stock</option>
            </select>
            <select
              className="ll-input"
              value={radiusKm}
              onChange={(e) => {
                const r = Number(e.target.value);
                setRadiusKm(r);
                if (activeCoords) void runRealDiscovery(activeCoords, r);
              }}
            >
              {[5, 10, 25, 50, 100].map((r) => (
                <option key={r} value={r}>Within {r} km</option>
              ))}
            </select>
            <select className="ll-input" value={minUnits} onChange={(e) => setMinUnits(Number(e.target.value))}>
              <option value={0}>All Statuses</option>
              <option value={1}>Min 1 Verified Unit</option>
              <option value={unitsNeeded}>Sufficient ({unitsNeeded}+ Units)</option>
            </select>
            <label className="ll-check-inline">
              <input type="checkbox" checked={onlyVerified} onChange={(e) => setOnlyVerified(e.target.checked)} /> Verified stock only
            </label>
          </div>

          {isDiscovering ? (
            <div className="ll-empty-sm">Retrieving real nearby blood banks and actual road routes...</div>
          ) : filteredBanks.length === 0 ? (
            <div className="ll-empty-sm">
              No matching real blood banks found within {radiusKm} km. Try expanding the radius up to 100 km.
              {onRequestDonorNetwork && (
                <div style={{ marginTop: 10 }}>
                  <button type="button" className="ll-btn ll-btn-primary" onClick={onRequestDonorNetwork}>
                    Open Emergency Donor Network
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="bf-bank-grid">{filteredBanks.map(renderBankCard)}</div>
          )}
        </div>
      </div>
    );
  }

  // ==================== STEP 3: Blood Bank Details ====================
  if (step === 'details' && selectedBank) {
    return (
      <div className="bf-shell">
        <div className="bf-card">
          <div className="bf-head">
            <div>
              <h3>{selectedBank.name}</h3>
              <p className="bf-sub">{selectedBank.address}</p>
            </div>
            <button type="button" className="mp-glossy-secondary" onClick={() => setStep('results')}>
              <ArrowLeft size={14} /> Back to Blood Banks
            </button>
          </div>
          <div className="bf-detail-grid" style={{ marginBottom: 14 }}>
            <div className="mp-review-item"><strong>Contact</strong>{selectedBank.phone || 'Blood bank contact information unavailable.'}</div>
            <div className="mp-review-item"><strong>Source / Verification</strong>{selectedBank.verified ? `Verified (${selectedBank.dataSource})` : `Unverified (${selectedBank.dataSource})`}</div>
            <div className="mp-review-item"><strong>{selectedBank.bloodGroup} · {selectedBank.component}</strong>{selectedBank.availableUnits !== null ? `${selectedBank.availableUnits} / ${selectedBank.requestedUnits} unit(s)` : 'Blood stock information unavailable.'}</div>
            <div className="mp-review-item"><strong>Road Distance &amp; Est. Time</strong>{selectedBank.roadDistanceKm !== null ? `${selectedBank.roadDistanceKm} km · ${selectedBank.durationText || 'Unavailable'}` : 'Live route calculation unavailable.'}</div>
            <div className="mp-review-item"><strong>Last Stock Update</strong>{selectedBank.lastStockUpdatedAt || 'Last stock update unavailable.'}</div>
            <div className="mp-review-item"><strong>Availability Status</strong>{selectedBank.availabilityStatus}</div>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {selectedBank.phone && (
              <a href={`tel:${selectedBank.phone}`} className="mp-glossy-secondary" style={{ textDecoration: 'none' }}>
                <Phone size={14} /> Call Blood Bank
              </a>
            )}
            <button
              type="button"
              className="mp-glossy-btn"
              onClick={() => {
                setStep('navigate');
                void computeRoadRoute(selectedBank, travelMode);
              }}
            >
              <Navigation size={14} /> Get Directions In-App
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== STEP 4: In-App Route & Navigation ====================
  const gmapsHref = selectedBank
    ? `https://www.google.com/maps/dir/?api=1&destination=${selectedBank.coords.lat},${selectedBank.coords.lng}&travelmode=${travelMode}`
    : '#';

  const svgPoints = (() => {
    const pts = routeResult?.coordinates || [];
    if (pts.length < 2) return '';
    const lngs = pts.map((p) => p[0]);
    const lats = pts.map((p) => p[1]);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const spanLng = Math.max(0.001, maxLng - minLng);
    const spanLat = Math.max(0.001, maxLat - minLat);
    return pts
      .map(([lng, lat]) => `${(36 + ((lng - minLng) / spanLng) * 388).toFixed(1)},${(214 - ((lat - minLat) / spanLat) * 178).toFixed(1)}`)
      .join(' ');
  })();

  return (
    <div className="bf-shell">
      <div className="bf-card">
        <div className="bf-head">
          <div>
            <h3>In-App Navigation → {selectedBank?.name || 'Destination'}</h3>
            <p className="bf-sub">Real road routing via OSRM ({travelMode}).</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="mp-glossy-secondary" onClick={() => setStep('results')}>
              <ArrowLeft size={14} /> Back to List
            </button>
            {selectedBank && (
              <a href={gmapsHref} target="_blank" rel="noopener noreferrer" className="mp-glossy-secondary" style={{ textDecoration: 'none' }}>
                <ExternalLink size={14} /> Open in Google Maps
              </a>
            )}
          </div>
        </div>

        <div className="bf-controls-row">
          <button type="button" className={`ll-chip ${travelMode === 'driving' ? 'active' : ''}`} onClick={() => { setTravelMode('driving'); if (selectedBank) void computeRoadRoute(selectedBank, 'driving'); }}>Driving</button>
          <button type="button" className={`ll-chip ${travelMode === 'walking' ? 'active' : ''}`} onClick={() => { setTravelMode('walking'); if (selectedBank) void computeRoadRoute(selectedBank, 'walking'); }}>Walking</button>
          <button type="button" className="ll-btn ll-btn-outline" onClick={() => selectedBank && void computeRoadRoute(selectedBank, travelMode)}>
            <RefreshCw size={13} /> Recalculate Route
          </button>
        </div>

        {routeError && <div className="ll-validation-box" style={{ marginBottom: 10 }}>{routeError}</div>}

        <div className="bf-map-shell">
          <div className="bf-route-svg-wrap">
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
              <span>● Origin: {locationText || 'Unconfirmed'}</span>
              <span>● Dest: {selectedBank?.name}</span>
            </div>
            <svg viewBox="0 0 460 250" style={{ width: '100%', height: 250 }}>
              <rect x="0" y="0" width="460" height="250" rx="12" fill="#172554" />
              {svgPoints ? (
                <>
                  <polyline fill="none" stroke="rgba(248,113,113,0.35)" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" points={svgPoints} />
                  <polyline fill="none" stroke="#ef4444" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" points={svgPoints} />
                  <circle cx={svgPoints.split(' ')[0].split(',')[0]} cy={svgPoints.split(' ')[0].split(',')[1]} r="8" fill="#38bdf8" stroke="#fff" strokeWidth="2.5" />
                  <circle cx={svgPoints.split(' ').slice(-1)[0].split(',')[0]} cy={svgPoints.split(' ').slice(-1)[0].split(',')[1]} r="9" fill="#ef4444" stroke="#fff" strokeWidth="2.5" />
                </>
              ) : (
                <text x="230" y="130" textAnchor="middle" fill="#cbd5e1" fontSize="13">
                  {routeLoading ? 'Calculating actual road route...' : 'Route information unavailable'}
                </text>
              )}
            </svg>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', fontWeight: 700 }}>
              <span>Road Distance: {routeResult ? `${routeResult.distanceKm} km` : 'Unavailable'}</span>
              <span>Est. Time: {routeResult ? `~${routeResult.durationMinutes} min` : 'Unavailable'}</span>
            </div>
          </div>

          <div>
            <div className="ll-field-label">Turn-by-Turn Directions</div>
            <div className="bf-steps-list">
              {routeResult?.steps?.length ? (
                routeResult.steps.map((s, i) => (
                  <div key={`${i}-${s}`} className="bf-step-item"><strong>{i + 1}.</strong> {s}</div>
                ))
              ) : (
                <div className="ll-empty-sm">Live route instructions unavailable.</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
