import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Crosshair, MapPin, Search } from 'lucide-react';
import { BLOOD_GROUPS, type Coordinates } from '../../types/bloodlink';
import { INDIA_STATES, INDIA_STATE_DISTRICTS } from '../../data/indiaLocations';
import { haversineDistanceKm } from '../../services/geo';
import '../../styles/bloodAvailabilityModule.css';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');

const MATRIX_COLS = [
  'A+Ve',
  'A-Ve',
  'B+Ve',
  'B-Ve',
  'O+Ve',
  'O-Ve',
  'AB+Ve',
  'AB-Ve',
  'Oh+VE',
  'Oh-VE',
] as const;

type MatrixCol = (typeof MATRIX_COLS)[number];

const MODULE_COMPONENTS = [
  'All',
  'Whole Blood',
  'Packed Red Blood Cells (PRBC)',
  'Fresh Frozen Plasma (FFP)',
  'Platelets',
  'Plasma',
  'Cryoprecipitate',
] as const;

interface StockRow {
  component: string;
  units: Record<MatrixCol, number | null>;
}

interface CentreRow {
  id: string;
  name: string;
  address: string;
  state: string | null;
  district: string | null;
  city: string | null;
  category: string;
  centreType: string;
  phone: string | null;
  email: string | null;
  lat: number;
  lng: number;
  distanceKm: number | null;
  availabilitySummary: string;
  totalMatchingUnits: number | null;
  lastUpdatedAt: string | null;
  dataSource: string;
  verificationStatus: 'Verified Live' | 'Registered / Manual' | 'Unverified Directory';
  stockMatrix: StockRow[];
}

interface BloodAvailabilityTableProps {
  backendConnected: boolean;
  onNotify: (title: string, desc?: string, tone?: 'success' | 'info' | 'warning' | 'error') => void;
}

function makeEmptyRow(comp: string): StockRow {
  return {
    component: comp,
    units: {
      'A+Ve': null,
      'A-Ve': null,
      'B+Ve': null,
      'B-Ve': null,
      'O+Ve': null,
      'O-Ve': null,
      'AB+Ve': null,
      'AB-Ve': null,
      'Oh+VE': null,
      'Oh-VE': null,
    },
  };
}

export function BloodAvailabilityTable({ backendConnected, onNotify }: BloodAvailabilityTableProps) {
  const [service] = useState('Blood Availability');
  const [selectedState, setSelectedState] = useState('');
  const [selectedDistrict, setSelectedDistrict] = useState('');
  const [bloodCentreQuery, setBloodCentreQuery] = useState('');
  const [bloodGroup, setBloodGroup] = useState('All');
  const [component, setComponent] = useState('All');
  const [sortBy, setSortBy] = useState<'nearest' | 'name'>('nearest');
  const [userCoords, setUserCoords] = useState<Coordinates | null>(null);
  const [locHint, setLocHint] = useState('');

  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [centres, setCentres] = useState<CentreRow[]>([]);
  const [tableFilter, setTableFilter] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const districts = useMemo(
    () => (selectedState ? INDIA_STATE_DISTRICTS[selectedState] ?? [] : []),
    [selectedState],
  );

  const detectGps = () => {
    if (!navigator.geolocation) {
      setLocHint('GPS unavailable — please select a State & District manually.');
      return;
    }
    setLocHint('Detecting GPS location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserCoords(coords);
        setLocHint(`GPS ready: ${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`);
      },
      () => setLocHint('GPS denied — use State & District dropdowns.'),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const runSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setLoading(true);
    setSearched(true);
    setErrorMsg(null);
    setPage(1);

    if (backendConnected) {
      try {
        const res = await fetch(`${API_BASE}/api/blood-availability/search`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            service,
            state: selectedState || undefined,
            district: selectedDistrict || undefined,
            bloodCentre: bloodCentreQuery.trim() || undefined,
            bloodGroup,
            component,
            lat: userCoords?.lat,
            lng: userCoords?.lng,
            sortBy,
          }),
          signal: AbortSignal.timeout(12000),
        });
        if (res.ok) {
          const data = (await res.json()) as { centres?: CentreRow[] };
          setCentres(data.centres ?? []);
          setLoading(false);
          return;
        }
      } catch {
        // Honest fallback to real OpenStreetMap directory (dash matrix — zero fake stock!)
      }
    }

    try {
      let origin = userCoords;
      if (!origin && (selectedDistrict || selectedState)) {
        const place = [selectedDistrict, selectedState, 'India'].filter(Boolean).join(', ');
        const gRes = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(place)}`,
          { signal: AbortSignal.timeout(8000) },
        );
        if (gRes.ok) {
          const rows = (await gRes.json()) as Array<{ lat: string; lon: string }>;
          if (rows[0]) {
            origin = { lat: Number(rows[0].lat), lng: Number(rows[0].lon) };
            setUserCoords(origin);
          }
        }
      }

      if (!origin) {
        setErrorMsg('Select a State/District or enable GPS to search real nearby blood centres.');
        setCentres([]);
        setLoading(false);
        return;
      }

      const delta = 0.45;
      const vb = `${origin.lng - delta},${origin.lat + delta},${origin.lng + delta},${origin.lat - delta}`;
      const [bbRes, hRes] = await Promise.all([
        fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=18&bounded=1&viewbox=${encodeURIComponent(vb)}&q=${encodeURIComponent(bloodCentreQuery.trim() || 'blood bank')}`,
          { signal: AbortSignal.timeout(10000) },
        ),
        fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=12&bounded=1&viewbox=${encodeURIComponent(vb)}&q=${encodeURIComponent('hospital')}`,
          { signal: AbortSignal.timeout(10000) },
        ),
      ]);
      const bbRows = bbRes.ok
        ? ((await bbRes.json()) as Array<{ place_id: number; display_name: string; lat: string; lon: string }>)
        : [];
      const hRows = hRes.ok
        ? ((await hRes.json()) as Array<{ place_id: number; display_name: string; lat: string; lon: string }>)
        : [];

      const compsToShow = component !== 'All' ? [component] : MODULE_COMPONENTS.filter((c) => c !== 'All');
      const seen = new Set<string>();
      const out: CentreRow[] = [];

      const push = (
        rows: Array<{ place_id: number; display_name: string; lat: string; lon: string }>,
        centreType: string,
      ) => {
        for (const r of rows) {
          const lat = Number(r.lat);
          const lng = Number(r.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          const name = r.display_name.split(',')[0]?.trim() || 'Blood Centre';
          const key = `${name.toLowerCase()}:${lat.toFixed(3)}:${lng.toFixed(3)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (
            bloodCentreQuery.trim() &&
            !r.display_name.toLowerCase().includes(bloodCentreQuery.trim().toLowerCase())
          ) {
            continue;
          }
          out.push({
            id: `osm-${r.place_id}`,
            name,
            address: r.display_name,
            state: selectedState || null,
            district: selectedDistrict || null,
            city: null,
            category: 'Directory Listing',
            centreType,
            phone: null,
            email: null,
            lat,
            lng,
            distanceKm: Number(haversineDistanceKm(origin!, { lat, lng }).toFixed(2)),
            availabilitySummary: 'Live stock unavailable (needs authorized source)',
            totalMatchingUnits: null,
            lastUpdatedAt: null,
            dataSource: 'openstreetmap',
            verificationStatus: 'Unverified Directory',
            stockMatrix: compsToShow.map((c) => makeEmptyRow(c)),
          });
        }
      };

      push(bbRows, 'Blood Bank');
      push(hRows, 'Blood Storage Centre');
      out.sort((a, b) =>
        sortBy === 'name' ? a.name.localeCompare(b.name) : (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999),
      );
      setCentres(out);
    } catch {
      setErrorMsg('Unable to reach inventory/directory services right now.');
      onNotify('Search failed', 'Check connection and try again.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const filteredCentres = useMemo(() => {
    const q = tableFilter.trim().toLowerCase();
    if (!q) return centres;
    return centres.filter((c) =>
      `${c.name} ${c.address} ${c.city || ''} ${c.district || ''} ${c.state || ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [centres, tableFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredCentres.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = filteredCentres.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const badgeCls = (st: CentreRow['verificationStatus']) =>
    st === 'Verified Live' ? 'live' : st === 'Registered / Manual' ? 'manual' : 'unver';

  return (
    <div className="bam-shell">
      <form className="bam-panel" onSubmit={runSearch}>
        <div className="bam-filter-row">
          <label className="ll-field">
            <span>Select Service</span>
            <select className="ll-input" value={service} disabled>
              <option value="Blood Availability">Blood Availability</option>
            </select>
          </label>
          <label className="ll-field">
            <span>Select State</span>
            <select
              className="ll-input"
              value={selectedState}
              onChange={(e) => {
                setSelectedState(e.target.value);
                setSelectedDistrict('');
              }}
            >
              <option value="">All States / UTs</option>
              {INDIA_STATES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="ll-field">
            <span>Select District</span>
            <select
              className="ll-input"
              value={selectedDistrict}
              onChange={(e) => setSelectedDistrict(e.target.value)}
              disabled={!selectedState}
            >
              <option value="">All Districts</option>
              {districts.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </label>
          <label className="ll-field">
            <span>Select Blood Centre</span>
            <input
              className="ll-input"
              placeholder="Hospital / blood bank..."
              value={bloodCentreQuery}
              onChange={(e) => setBloodCentreQuery(e.target.value)}
            />
          </label>
          <label className="ll-field">
            <span>Select Blood Group</span>
            <select className="ll-input" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)}>
              <option value="All">All</option>
              {BLOOD_GROUPS.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </select>
          </label>
          <label className="ll-field">
            <span>Select Blood Component</span>
            <select className="ll-input" value={component} onChange={(e) => setComponent(e.target.value)}>
              {MODULE_COMPONENTS.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <button type="submit" className="mp-glossy-btn" style={{ height: 40, padding: '0 22px' }} disabled={loading}>
            <Search size={14} /> {loading ? 'Searching...' : 'SEARCH'}
          </button>
        </div>

        <div className="bam-toolbar" style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="ll-btn ll-btn-outline" onClick={detectGps}>
              <Crosshair size={13} /> Detect GPS Location
            </button>
            <select className="ll-input" value={sortBy} onChange={(e) => setSortBy(e.target.value as 'nearest' | 'name')}>
              <option value="nearest">Sort: Nearest Centre</option>
              <option value="name">Sort: Name (A–Z)</option>
            </select>
            {locHint && <span className="ll-muted" style={{ fontSize: '0.75rem' }}>{locHint}</span>}
          </div>
          <span className="ll-muted" style={{ fontSize: '0.74rem' }}>
            BloodBee never fabricates stock — unavailable/untracked counts show <strong>–</strong>.
          </span>
        </div>
      </form>

      {errorMsg && <div className="ll-validation-box">{errorMsg}</div>}

      {/* Separate quick-filter search bar above the results table */}
      {searched && (
        <div className="bam-toolbar">
          <input
            className="ll-input"
            style={{ maxWidth: 420, flex: 1 }}
            placeholder="Filter displayed records by centre, hospital, city, district, or address..."
            value={tableFilter}
            onChange={(e) => {
              setTableFilter(e.target.value);
              setPage(1);
            }}
          />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span className="ll-muted" style={{ fontSize: '0.78rem' }}>
              Showing <strong>{filteredCentres.length}</strong> record(s)
            </span>
            <select className="ll-input" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
              <option value={10}>10 / page</option>
              <option value={20}>20 / page</option>
              <option value={50}>50 / page</option>
            </select>
          </div>
        </div>
      )}

      {loading ? (
        <div className="bam-panel ll-empty-sm">Loading blood availability records...</div>
      ) : !searched ? (
        <div className="bam-panel ll-empty-sm">
          Select State, District, Blood Group, Component, or enable GPS, then click <strong>SEARCH</strong> to load blood centres and expandable stock tables.
        </div>
      ) : pageItems.length === 0 ? (
        <div className="bam-panel ll-empty-sm">
          No matching blood centres found for the selected filters. Try expanding to All Districts or clearing the filter box.
        </div>
      ) : (
        <>
          <div className="bam-table-wrap">
            <table className="bam-table">
              <thead>
                <tr>
                  <th>S.No.</th>
                  <th>Blood Centre</th>
                  <th>Category</th>
                  <th>Availability</th>
                  <th>Last Updated</th>
                  <th>Type</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((c, idx) => {
                  const serial = (safePage - 1) * pageSize + idx + 1;
                  const isOpen = Boolean(expandedIds[c.id]);
                  return (
                    <Fragment key={c.id}>
                      <tr>
                        <td><strong>{serial}</strong></td>
                        <td>
                          <strong>{c.name}</strong>
                          <div className="ll-muted" style={{ fontSize: '0.74rem', marginTop: 2 }}>
                            <MapPin size={11} style={{ verticalAlign: '-1px' }} /> {c.address}
                            {c.distanceKm !== null && <strong> · {c.distanceKm} km</strong>}
                          </div>
                          {c.phone && <div className="ll-muted" style={{ fontSize: '0.73rem' }}>Phone: {c.phone}</div>}
                        </td>
                        <td>{c.category}</td>
                        <td>
                          <div>{c.availabilitySummary}</div>
                          <span className={`bam-src-badge ${badgeCls(c.verificationStatus)}`}>
                            {c.verificationStatus}
                          </span>
                        </td>
                        <td>{c.lastUpdatedAt ? new Date(c.lastUpdatedAt).toLocaleString() : 'Not recently verified'}</td>
                        <td>{c.centreType}</td>
                        <td>
                          <button
                            type="button"
                            className={isOpen ? 'll-btn ll-btn-outline' : 'mp-glossy-btn'}
                            style={{ fontSize: '0.73rem', padding: '7px 10px', whiteSpace: 'nowrap' }}
                            onClick={() => toggleExpand(c.id)}
                          >
                            {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />} View Stock Availability
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr>
                          <td colSpan={7} className="bam-expand-cell">
                            <div style={{ fontWeight: 800, color: '#520812', marginBottom: 8, fontSize: '0.82rem' }}>
                              Component-Wise &amp; Blood Group-Wise Stock — {c.name}
                              <span className="ll-muted" style={{ fontWeight: 600, marginLeft: 8 }}>
                                (Source: {c.dataSource} · {c.verificationStatus})
                              </span>
                            </div>
                            <div className="bam-matrix-wrap">
                              <table className="bam-matrix">
                                <thead>
                                  <tr>
                                    <th>S.No.</th>
                                    <th>Blood Component</th>
                                    {MATRIX_COLS.map((col) => (
                                      <th key={col}>{col}</th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {c.stockMatrix.map((row, rIdx) => (
                                    <tr key={row.component}>
                                      <td>{rIdx + 1}</td>
                                      <td>{row.component}</td>
                                      {MATRIX_COLS.map((col) => {
                                        const val = row.units[col];
                                        const cls =
                                          val === null || val === 0
                                            ? 'bam-unit-zero'
                                            : val <= 4
                                              ? 'bam-unit-low'
                                              : 'bam-unit-pos';
                                        return (
                                          <td key={col} className={cls}>
                                            {val === null ? '–' : val}
                                          </td>
                                        );
                                      })}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="bam-pagination">
            <span>
              Page <strong>{safePage}</strong> of <strong>{totalPages}</strong> ({filteredCentres.length} total centres)
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="ll-btn ll-btn-outline" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                ← Previous
              </button>
              <button type="button" className="ll-btn ll-btn-outline" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                Next →
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
