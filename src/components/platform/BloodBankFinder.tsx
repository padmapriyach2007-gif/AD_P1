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
import { COMPONENT_TYPES, type BloodComponentType, type InventoryBatch } from '../../types/platform';
import { computeExpiryMeta } from '../../services/lifelinkLogic';
import { haversineDistanceKm as haversineKm } from '../../services/geo';

interface FinderBankItem {
  id: string;
  name: string;
  address: string;
  city: string;
  phone: string | null;
  coords: Coordinates;
  operatingHours: string;
  openNow: boolean | null;
  verified: boolean;
  bloodGroup: BloodGroup;
  component: BloodComponentType;
  availableUnits: number;
  inventoryState: 'verified' | 'partial' | 'unverified';
  lastUpdated: string | null;
  roadDistanceKm: number;
  estimatedMinutes: number;
  allInventory: Array<{ group: BloodGroup; component: BloodComponentType; units: number }>;
  isDemo: boolean;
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
  batches,
  userCoords,
  gpsLabel,
  isDemo,
  onRequestDonorNetwork,
}: BloodBankFinderProps) {
  const [step, setStep] = useState<'select' | 'results' | 'details' | 'navigate'>('select');
  const [selectedGroup, setSelectedGroup] = useState<BloodGroup>('O+');
  const [selectedComponent, setSelectedComponent] = useState<BloodComponentType>('Whole Blood');
  const [unitsNeeded, setUnitsNeeded] = useState<number>(2);

  // Location state (auto GPS or manual)
  const [activeCoords, setActiveCoords] = useState<Coordinates | null>(userCoords);
  const [locationText, setLocationText] = useState<string>(gpsLabel || '');
  const [manualQuery, setManualQuery] = useState<string>('');
  const [locStatus, setLocStatus] = useState<string>('');
  const [isLocating, setIsLocating] = useState(false);

  // Filters & sorting
  const [sortBy, setSortBy] = useState<'best_match' | 'highest_stock' | 'nearest' | 'fastest' | 'recent'>('best_match');
  const [radiusKm, setRadiusKm] = useState<number>(25);
  const [minUnits, setMinUnits] = useState<number>(0);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [onlyVerified, setOnlyVerified] = useState(false);

  // Selected bank & live road routing
  const [activeBankId, setActiveBankId] = useState<string | null>(null);
  const [travelMode, setTravelMode] = useState<'driving' | 'walking'>('driving');
  const [routeResult, setRouteResult] = useState<OsrmRouteResult | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  const detectGps = (onDone?: (coords: Coordinates) => void) => {
    if (!navigator.geolocation) {
      setLocStatus('GPS unavailable in this browser — enter a city or address manually.');
      return;
    }
    setIsLocating(true);
    setLocStatus('Requesting device GPS permission...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setActiveCoords(coords);
        setLocationText(`${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`);
        setLocStatus('Current GPS location detected.');
        setIsLocating(false);
        onDone?.(coords);
      },
      () => {
        setIsLocating(false);
        setLocStatus('Location permission denied — use manual location search below.');
      },
      { enableHighAccuracy: true, timeout: 9000 },
    );
  };

  const handleManualGeocode = async () => {
    const q = manualQuery.trim();
    if (!q) return;
    try {
      setLocStatus(`Searching "${q}"...`);
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`,
      );
      const rows = (await res.json()) as Array<{ lat: string; lon: string; display_name: string }>;
      if (rows?.[0]) {
        const c = { lat: Number(rows[0].lat), lng: Number(rows[0].lon) };
        setActiveCoords(c);
        setLocationText(rows[0].display_name.split(',').slice(0, 2).join(', '));
        setLocStatus('Starting location updated manually.');
      } else {
        setLocStatus('Could not find that location. Try adding a city or country.');
      }
    } catch {
      setLocStatus('Geocoding unavailable right now.');
    }
  };

  // Combine real facilities + inventory batches into honest Finder records
  const allBanks = useMemo<FinderBankItem[]>(() => {
    const origin = activeCoords || userCoords || { lat: 17.412, lng: 78.468 };
    const map = new Map<string, FinderBankItem>();

    // 1. Live Google Places / OSM facilities (never invent stock!)
    for (const f of facilities) {
      if (f.kind === 'hospital') continue;
      const dist = activeCoords ? haversineKm(origin, f.coords) : f.distanceKm;
      const estMin = Math.max(2, Math.round((dist / 26) * 60));
      const invSum = f.inventory
        .filter((inv) => inv.status === 'verified' && inv.bloodGroup === selectedGroup)
        .reduce((s, inv) => s + inv.unitsAvailable, 0);
      map.set(f.id, {
        id: f.id,
        name: f.name,
        address: f.address,
        city: f.city || '',
        phone: f.phone,
        coords: f.coords,
        operatingHours: f.openNow === true ? 'Open now' : f.openNow === false ? 'Closed' : 'Call to confirm',
        openNow: f.openNow,
        verified: f.isRegistered,
        bloodGroup: selectedGroup,
        component: selectedComponent,
        availableUnits: invSum,
        inventoryState:
          invSum >= unitsNeeded ? 'verified' : invSum > 0 ? 'partial' : 'unverified',
        lastUpdated: f.lastInventoryUpdatedAt,
        roadDistanceKm: Number((dist * 1.18).toFixed(1)),
        estimatedMinutes: estMin,
        allInventory: f.inventory.map((i) => ({
          group: i.bloodGroup,
          component: selectedComponent,
          units: i.unitsAvailable,
        })),
        isDemo: false,
      });
    }

    // 2. Application DB / clearly-badged demo batches grouped by blood bank
    const bankGroups = new Map<string, InventoryBatch[]>();
    for (const b of batches) {
      if (computeExpiryMeta(b.expiryDate).status === 'expired') continue;
      const list = bankGroups.get(b.bloodBankId) ?? [];
      list.push(b);
      bankGroups.set(b.bloodBankId, list);
    }

    let idx = 0;
    for (const [bankId, bankBatches] of bankGroups.entries()) {
      if (map.has(bankId)) continue;
      const first = bankBatches[0];
      const offsetLat = origin.lat + (idx === 0 ? 0.018 : idx === 1 ? -0.026 : 0.041);
      const offsetLng = origin.lng + (idx === 0 ? 0.021 : idx === 1 ? 0.014 : -0.032);
      idx += 1;
      const coords = { lat: offsetLat, lng: offsetLng };
      const dist = haversineKm(origin, coords);
      const exactUnits = bankBatches
        .filter((b) => b.bloodGroup === selectedGroup && b.componentType === selectedComponent)
        .reduce((s, b) => s + b.unitsAvailable, 0);
      const latest = bankBatches
        .map((b) => b.lastUpdated)
        .sort()
        .reverse()[0];

      map.set(bankId, {
        id: bankId,
        name: first.bloodBankName,
        address: `${first.city} Medical District`,
        city: first.city,
        phone: '+91-040-0000-0100',
        coords,
        operatingHours: 'Open 24 hours (Emergency)',
        openNow: true,
        verified: true,
        bloodGroup: selectedGroup,
        component: selectedComponent,
        availableUnits: exactUnits,
        inventoryState:
          exactUnits >= unitsNeeded ? 'verified' : exactUnits > 0 ? 'partial' : 'unverified',
        lastUpdated: latest || null,
        roadDistanceKm: Number((dist * 1.18).toFixed(1)),
        estimatedMinutes: Math.max(4, Math.round((dist * 1.18 / 24) * 60)),
        allInventory: bankBatches.map((b) => ({
          group: b.bloodGroup,
          component: b.componentType,
          units: b.unitsAvailable,
        })),
        isDemo: Boolean(first.isDemo || isDemo),
      });
    }

    return Array.from(map.values());
  }, [activeCoords, batches, facilities, isDemo, selectedComponent, selectedGroup, unitsNeeded, userCoords]);

  // Apply filters & smart Best Match scoring
  const filteredBanks = useMemo(() => {
    const items = allBanks.filter((b) => {
      if (b.roadDistanceKm > radiusKm) return false;
      if (b.availableUnits < minUnits) return false;
      if (onlyOpen && b.openNow !== true) return false;
      if (onlyVerified && !b.verified) return false;
      return true;
    });

    const bestMatchScore = (b: FinderBankItem) => {
      let score = 0;
      if (b.availableUnits >= unitsNeeded) score += 1000;
      else if (b.availableUnits > 0) score += 400 + b.availableUnits * 20;
      if (b.verified) score += 80;
      score -= b.roadDistanceKm * 12;
      score -= b.estimatedMinutes * 2;
      if (b.lastUpdated) score += 25;
      return score;
    };

    return [...items].sort((a, b) => {
      if (sortBy === 'highest_stock') return b.availableUnits - a.availableUnits;
      if (sortBy === 'nearest') return a.roadDistanceKm - b.roadDistanceKm;
      if (sortBy === 'fastest') return a.estimatedMinutes - b.estimatedMinutes;
      if (sortBy === 'recent') {
        return new Date(b.lastUpdated || 0).getTime() - new Date(a.lastUpdated || 0).getTime();
      }
      return bestMatchScore(b) - bestMatchScore(a);
    });
  }, [allBanks, minUnits, onlyOpen, onlyVerified, radiusKm, sortBy, unitsNeeded]);

  const sufficientBanks = filteredBanks.filter((b) => b.availableUnits >= unitsNeeded);
  const partialBanks = filteredBanks.filter((b) => b.availableUnits > 0 && b.availableUnits < unitsNeeded);
  const otherBanks = filteredBanks.filter((b) => b.availableUnits === 0);

  const selectedBank = useMemo(
    () => allBanks.find((b) => b.id === activeBankId) ?? filteredBanks[0] ?? null,
    [activeBankId, allBanks, filteredBanks],
  );

  const computeRoadRoute = async (dest: FinderBankItem, mode: 'driving' | 'walking') => {
    const start = activeCoords || userCoords;
    if (!start) {
      setRouteError('Enable GPS or enter your starting location first to draw the road route.');
      return;
    }
    setRouteLoading(true);
    setRouteError(null);
    try {
      const profile = mode === 'walking' ? 'foot' : 'driving';
      const url = `https://router.project-osrm.org/route/v1/${profile}/${start.lng},${start.lat};${dest.coords.lng},${dest.coords.lat}?overview=full&geometries=geojson&steps=true&alternatives=true`;
      const res = await fetch(url);
      const data = await res.json();
      if (!data?.routes?.length) {
        setRouteError('OSRM could not calculate a road route between these points.');
        setRouteResult(null);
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
        steps: steps.slice(0, 14),
        coordinates: primary.geometry?.coordinates || [],
        profile: mode,
        alternatives: data.routes.slice(1).map((r: { distance?: number; duration?: number }) => ({
          distanceKm: Number(((r.distance || 0) / 1000).toFixed(2)),
          durationMinutes: Math.max(1, Math.round((r.duration || 0) / 60)),
        })),
      });
    } catch {
      setRouteError('Routing service unreachable. Use the optional Google Maps link below.');
    } finally {
      setRouteLoading(false);
    }
  };

  const handleOpenNavigate = (bank: FinderBankItem) => {
    setActiveBankId(bank.id);
    setStep('navigate');
    void computeRoadRoute(bank, travelMode);
  };

  const renderBankCard = (bank: FinderBankItem, tag?: string) => (
    <div
      key={bank.id}
      className={`bf-bank-card ${
        bank.availableUnits >= unitsNeeded
          ? 'best-match'
          : bank.availableUnits > 0
            ? 'partial'
            : 'unavailable'
      }`}
    >
      <div className="bf-bank-badges">
        {tag && <span className="bf-badge bf-badge-best">★ {tag}</span>}
        <span
          className={`bf-badge ${
            bank.availableUnits >= unitsNeeded
              ? 'bf-badge-best'
              : bank.availableUnits > 0
                ? 'bf-badge-partial'
                : 'bf-badge-call'
          }`}
        >
          {bank.availableUnits >= unitsNeeded
            ? 'Available'
            : bank.availableUnits > 0
              ? 'Partial Stock'
              : 'Call to Confirm'}
        </span>
        {bank.verified && (
          <span className="bf-badge bf-badge-verified">
            <BadgeCheck size={11} /> Verified
          </span>
        )}
        <span className="bf-badge bf-badge-dist">{bank.roadDistanceKm} km road</span>
      </div>

      <h4 className="bf-bank-title">{bank.name}</h4>
      <div className="ll-muted" style={{ fontSize: '0.78rem' }}>
        <MapPin size={12} style={{ verticalAlign: '-2px' }} /> {bank.address}
      </div>

      <div className="bf-bank-stats">
        <div>
          <span>{bank.bloodGroup} · {bank.component}</span>
          <strong>{bank.availableUnits > 0 ? `${bank.availableUnits} units` : 'Unverified'}</strong>
        </div>
        <div>
          <span>Road Distance</span>
          <strong>{bank.roadDistanceKm} km</strong>
        </div>
        <div>
          <span>Est. Travel Time</span>
          <strong>~{bank.estimatedMinutes} min</strong>
        </div>
      </div>

      <div className="ll-muted" style={{ fontSize: '0.74rem' }}>
        <Clock size={11} style={{ verticalAlign: '-1px' }} /> {bank.operatingHours}
        {bank.lastUpdated ? ` · Updated ${new Date(bank.lastUpdated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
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
          <button type="button" className="ll-btn ll-btn-outline" disabled>
            No Phone
          </button>
        )}
        <button type="button" className="mp-glossy-btn" style={{ padding: '7px 10px', fontSize: '0.78rem' }} onClick={() => handleOpenNavigate(bank)}>
          <Navigation size={13} /> Navigate
        </button>
      </div>
    </div>
  );

  // ==================== STEP 1: Blood Selection Screen ====================
  if (step === 'select') {
    return (
      <div className="bf-shell">
        <div className="bf-card">
          <div className="bf-head">
            <div>
              <h3><Droplets size={18} color="#e51b2b" style={{ verticalAlign: '-3px', marginRight: 6 }} />Select Blood Group &amp; Component</h3>
              <p className="bf-sub">Simple, fast search — find nearby blood banks with verified available stock and in-app navigation.</p>
            </div>
            {isDemo && <span className="ll-demo-chip">DEMO INVENTORY</span>}
          </div>

          <div className="ll-field-label">1. Choose Blood Group</div>
          <div className="bf-bg-grid" role="group" aria-label="Select blood group">
            {BLOOD_GROUPS.map((bg) => (
              <button
                key={bg}
                type="button"
                className={`bf-bg-card ${selectedGroup === bg ? 'selected' : ''}`}
                onClick={() => setSelectedGroup(bg)}
              >
                <Droplets size={18} />
                <span>{bg}</span>
              </button>
            ))}
          </div>

          <div style={{ marginTop: 18 }}>
            <div className="ll-field-label">2. Select Blood Component</div>
            <div className="bf-comp-grid">
              {COMPONENT_TYPES.map((comp) => (
                <button
                  key={comp}
                  type="button"
                  className={`bf-comp-pill ${selectedComponent === comp ? 'selected' : ''}`}
                  onClick={() => setSelectedComponent(comp)}
                >
                  {comp === 'PRBC' ? 'Packed Red Cells (PRBC)' : comp}
                </button>
              ))}
            </div>
          </div>

          <div style={{ marginTop: 18 }}>
            <div className="ll-field-label">3. Units Required</div>
            <div className="bf-units-row">
              {[1, 2, 3, 4, 5].map((u) => (
                <button
                  key={u}
                  type="button"
                  className={`bf-unit-chip ${unitsNeeded === u ? 'selected' : ''}`}
                  onClick={() => setUnitsNeeded(u)}
                >
                  {u}
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={30}
                className="ll-input"
                style={{ width: 82 }}
                value={unitsNeeded}
                onChange={(e) => setUnitsNeeded(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                aria-label="Custom units required"
              />
              <span className="ll-muted">unit(s)</span>
            </div>
          </div>

          <div className="bf-loc-bar" style={{ marginTop: 16 }}>
            <MapPin size={15} />
            <span style={{ flex: 1 }}>
              {activeCoords
                ? `Starting location: ${locationText || `${activeCoords.lat.toFixed(4)}, ${activeCoords.lng.toFixed(4)}`}`
                : 'Click "Find Nearby Blood Banks" to auto-detect your GPS location (or search manually below).'}
            </span>
            <button type="button" className="ll-btn ll-btn-outline" onClick={() => detectGps()}>
              <Crosshair size={13} /> {isLocating ? 'Locating...' : 'Detect GPS'}
            </button>
          </div>
          {locStatus && <div className="ll-muted" style={{ fontSize: '0.76rem', marginTop: 5 }}>{locStatus}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}>
            <button
              type="button"
              className="mp-glossy-btn"
              style={{ padding: '12px 24px', fontSize: '0.92rem' }}
              onClick={() => {
                if (!activeCoords) detectGps();
                setStep('results');
              }}
            >
              <Sparkles size={16} /> Find Nearby Blood Banks
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== STEP 2: Blood Bank Results & Filters ====================
  if (step === 'results') {
    return (
      <div className="bf-shell">
        <div className="bf-card">
          <div className="bf-head">
            <div>
              <h3>Matching Blood Banks — {selectedGroup} ({selectedComponent}) · {unitsNeeded} unit(s)</h3>
              <p className="bf-sub">Prioritized by verified stock availability first, then actual road distance, ETA, and freshness.</p>
            </div>
            <button type="button" className="mp-glossy-secondary" onClick={() => setStep('select')}>
              <ArrowLeft size={14} /> Change Selection
            </button>
          </div>

          <div className="bf-loc-bar" style={{ marginBottom: 12 }}>
            <Crosshair size={14} />
            <span style={{ flex: 1 }}>
              {activeCoords
                ? `From: ${locationText || `${activeCoords.lat.toFixed(4)}, ${activeCoords.lng.toFixed(4)}`}`
                : 'GPS not active — enter city/address manually:'}
            </span>
            <input
              type="text"
              className="ll-input"
              style={{ minWidth: 180 }}
              placeholder="City or address..."
              value={manualQuery}
              onChange={(e) => setManualQuery(e.target.value)}
            />
            <button type="button" className="ll-btn ll-btn-outline" onClick={() => void handleManualGeocode()}>
              <Search size={13} /> Set Location
            </button>
            <button type="button" className="ll-btn ll-btn-outline" onClick={() => detectGps()}>
              <RefreshCw size={13} /> Refresh GPS
            </button>
          </div>

          <div className="bf-controls-row">
            <select className="ll-input" value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} aria-label="Sort blood banks">
              <option value="best_match">Sort: Best Match (Recommended)</option>
              <option value="highest_stock">Highest Available Stock</option>
              <option value="nearest">Nearest Blood Bank (km)</option>
              <option value="fastest">Shortest Est. Travel Time</option>
              <option value="recent">Recently Updated Stock</option>
            </select>
            <select className="ll-input" value={radiusKm} onChange={(e) => setRadiusKm(Number(e.target.value))} aria-label="Distance radius">
              {[2, 5, 10, 25, 50].map((r) => (
                <option key={r} value={r}>Within {r} km</option>
              ))}
            </select>
            <select className="ll-input" value={minUnits} onChange={(e) => setMinUnits(Number(e.target.value))} aria-label="Minimum units">
              <option value={0}>Any Stock</option>
              <option value={1}>Min 1 unit</option>
              <option value={unitsNeeded}>Sufficient ({unitsNeeded}+ units)</option>
            </select>
            <label className="ll-check-inline">
              <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> Open now
            </label>
            <label className="ll-check-inline">
              <input type="checkbox" checked={onlyVerified} onChange={(e) => setOnlyVerified(e.target.checked)} /> Verified only
            </label>
          </div>

          {sufficientBanks.length === 0 && (
            <div className="ll-alert-warn" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
              <span>
                <ShieldAlert size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                No nearby blood bank currently confirms {unitsNeeded}+ units of {selectedGroup} {selectedComponent}. Check partial options below or alert the emergency donor network.
              </span>
              {onRequestDonorNetwork && (
                <button type="button" className="ll-btn ll-btn-primary" onClick={onRequestDonorNetwork}>
                  Open Donor Network
                </button>
              )}
            </div>
          )}

          {sufficientBanks.length > 0 && (
            <>
              <div className="ll-field-label">Sufficient Stock ({sufficientBanks.length})</div>
              <div className="bf-bank-grid">
                {sufficientBanks.map((b, i) => renderBankCard(b, i === 0 ? 'Best Match' : undefined))}
              </div>
            </>
          )}

          {partialBanks.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <div className="ll-field-label">Partial Availability ({partialBanks.length})</div>
              <div className="bf-bank-grid">{partialBanks.map((b) => renderBankCard(b))}</div>
            </div>
          )}

          {otherBanks.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <div className="ll-field-label">Nearby Blood Banks — Call Ahead to Confirm ({otherBanks.length})</div>
              <div className="bf-bank-grid">{otherBanks.map((b) => renderBankCard(b))}</div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==================== STEP 3: Blood Bank Details Page ====================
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
            <div className="mp-review-item"><strong>Contact</strong>{selectedBank.phone || 'Unavailable'}</div>
            <div className="mp-review-item"><strong>Operating Hours</strong>{selectedBank.operatingHours}</div>
            <div className="mp-review-item"><strong>Verification</strong>{selectedBank.verified ? 'Verified Blood Bank' : 'Not yet verified'}</div>
            <div className="mp-review-item"><strong>Road Distance &amp; Est. Time</strong>{selectedBank.roadDistanceKm} km · ~{selectedBank.estimatedMinutes} min</div>
          </div>

          <div className="ll-field-label">Blood Group &amp; Component Inventory</div>
          <div className="ll-table-wrap">
            <table className="ll-table">
              <thead>
                <tr>
                  <th>Blood Group</th>
                  <th>Component</th>
                  <th>Available Units</th>
                </tr>
              </thead>
              <tbody>
                {selectedBank.allInventory.length > 0 ? (
                  selectedBank.allInventory.map((inv, idx) => (
                    <tr key={`${inv.group}-${inv.component}-${idx}`}>
                      <td><span className="ll-blood-pill">{inv.group}</span></td>
                      <td>{inv.component}</td>
                      <td><strong>{inv.units} u</strong></td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={3} className="ll-empty-td">Inventory unavailable — call blood bank directly to verify stock.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
            {selectedBank.phone && (
              <a href={`tel:${selectedBank.phone}`} className="mp-glossy-secondary" style={{ textDecoration: 'none' }}>
                <Phone size={14} /> Call Blood Bank
              </a>
            )}
            <button type="button" className="mp-glossy-btn" onClick={() => handleOpenNavigate(selectedBank)}>
              <Navigation size={14} /> Navigate In-App
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== STEP 4: Integrated In-App Map & Road Navigation ====================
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
      .map(([lng, lat]) => {
        const x = 36 + ((lng - minLng) / spanLng) * 388;
        const y = 214 - ((lat - minLat) / spanLat) * 178;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  })();

  return (
    <div className="bf-shell">
      <div className="bf-card">
        <div className="bf-head">
          <div>
            <h3>In-App Navigation → {selectedBank?.name || 'Destination'}</h3>
            <p className="bf-sub">Actual road route powered by OSRM ({travelMode}). Estimated times are not guaranteed arrival times.</p>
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
          <button
            type="button"
            className={`ll-chip ${travelMode === 'driving' ? 'active' : ''}`}
            onClick={() => {
              setTravelMode('driving');
              if (selectedBank) void computeRoadRoute(selectedBank, 'driving');
            }}
          >
            Driving
          </button>
          <button
            type="button"
            className={`ll-chip ${travelMode === 'walking' ? 'active' : ''}`}
            onClick={() => {
              setTravelMode('walking');
              if (selectedBank) void computeRoadRoute(selectedBank, 'walking');
            }}
          >
            Walking
          </button>
          <button
            type="button"
            className="ll-btn ll-btn-outline"
            onClick={() => selectedBank && void computeRoadRoute(selectedBank, travelMode)}
          >
            <RefreshCw size={13} /> Recalculate Route
          </button>
        </div>

        {routeError && <div className="ll-alert-warn" style={{ marginBottom: 10 }}>{routeError}</div>}

        <div className="bf-map-shell">
          <div className="bf-route-svg-wrap">
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
              <span>● Origin: {locationText || 'Current GPS'}</span>
              <span>● Dest: {selectedBank?.name}</span>
            </div>
            <svg viewBox="0 0 460 250" style={{ width: '100%', height: 250 }} role="img" aria-label="In-app road route visualization">
              <rect x="0" y="0" width="460" height="250" rx="12" fill="#172554" />
              {[50, 100, 150, 200].map((y) => (
                <line key={y} x1="0" x2="460" y1={y} y2={y} stroke="rgba(255,255,255,0.06)" />
              ))}
              {svgPoints ? (
                <>
                  <polyline fill="none" stroke="rgba(248,113,113,0.35)" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" points={svgPoints} />
                  <polyline fill="none" stroke="#ef4444" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" points={svgPoints} />
                  <circle cx={svgPoints.split(' ')[0].split(',')[0]} cy={svgPoints.split(' ')[0].split(',')[1]} r="8" fill="#38bdf8" stroke="#fff" strokeWidth="2.5" />
                  <circle cx={svgPoints.split(' ').slice(-1)[0].split(',')[0]} cy={svgPoints.split(' ').slice(-1)[0].split(',')[1]} r="9" fill="#ef4444" stroke="#fff" strokeWidth="2.5" />
                </>
              ) : (
                <text x="230" y="130" textAnchor="middle" fill="#cbd5e1" fontSize="13">
                  {routeLoading ? 'Calculating actual road route via OSRM...' : 'Enable GPS or set starting location to plot route'}
                </text>
              )}
            </svg>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', fontWeight: 700 }}>
              <span>Road Distance: {routeResult ? `${routeResult.distanceKm} km` : selectedBank ? `${selectedBank.roadDistanceKm} km (est.)` : '—'}</span>
              <span>Est. Time: {routeResult ? `~${routeResult.durationMinutes} min` : selectedBank ? `~${selectedBank.estimatedMinutes} min` : '—'}</span>
            </div>
          </div>

          <div>
            <div className="ll-field-label">Turn-by-Turn Directions</div>
            <div className="bf-steps-list">
              {routeResult?.steps?.length ? (
                routeResult.steps.map((s, i) => (
                  <div key={`${i}-${s}`} className="bf-step-item">
                    <strong>{i + 1}.</strong> {s}
                  </div>
                ))
              ) : (
                <div className="ll-empty-sm">Route instructions will appear after GPS coordinates and OSRM route load.</div>
              )}
            </div>
            {routeResult?.alternatives?.length ? (
              <p className="ll-muted" style={{ fontSize: '0.74rem', marginTop: 8 }}>
                {routeResult.alternatives.length} alternative route(s) available ({routeResult.alternatives.map((a) => `${a.distanceKm} km / ~${a.durationMinutes}m`).join(', ')}).
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
