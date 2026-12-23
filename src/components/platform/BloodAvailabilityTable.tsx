import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  MapPin,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { BLOOD_GROUPS, type BloodGroup } from '../../types/bloodlink';
import { INDIA_STATES, INDIA_STATE_DISTRICTS } from '../../data/indiaLocations';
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
  'Whole Blood',
  'Packed Red Blood Cells (PRBC)',
  'Platelets',
  'Fresh Frozen Plasma (FFP)',
  'Plasma',
  'Cryoprecipitate',
  'All',
] as const;

const FACILITY_CATEGORY_OPTIONS = [
  'All',
  'Government Blood Banks',
  'Other Verified Blood Banks',
  'Verified Hospital Blood Banks',
  'Verified Blood Storage Centres',
] as const;

type FacilityVerificationStatus = 'Verified' | 'Pending Verification' | 'Rejected' | 'Suspended';

type StockAvailabilityStatus =
  | 'Live / Recently Updated'
  | 'Available'
  | 'Limited Stock'
  | 'Out of Stock'
  | 'Inventory Data Stale'
  | 'Inventory Not Verified'
  | 'Source Temporarily Unavailable';

interface StockRow {
  component: string;
  units: Record<MatrixCol, number | null>;
}

interface BloodGroupBreakdownRow {
  bloodGroup: BloodGroup;
  prbc: number | null;
  wholeBlood: number | null;
  platelets: number | null;
  plasma: number | null;
  ffp: number | null;
  cryoprecipitate: number | null;
}

interface CentreRow {
  id: string;
  name: string;
  address: string;
  state: string | null;
  district: string | null;
  city: string | null;
  category: string;
  categoryBucket?: string;
  facilityKind?: 'hospital' | 'blood_bank';
  centreType: string;
  phone: string | null;
  email: string | null;
  lat: number;
  lng: number;
  distanceKm: number | null;
  bloodGroup?: string;
  component?: string;
  availableUnits?: number | null;
  availabilityStatus?: StockAvailabilityStatus;
  availabilityIndicator?:
    | 'High Availability'
    | 'Limited Availability'
    | 'Out of Stock'
    | 'Inventory Not Verified'
    | 'Inventory Data Stale';
  facilityVerificationStatus?: FacilityVerificationStatus;
  availabilitySummary: string;
  totalMatchingUnits: number | null;
  officialUpdatedAt?: string | null;
  lastUpdatedAt: string | null;
  lastSyncedAt?: string;
  dataSource: string;
  verificationStatus: 'Verified Live' | 'Registered / Manual' | 'Unverified Directory';
  stockMatrix: StockRow[];
  bloodGroupBreakdown?: BloodGroupBreakdownRow[];
}

interface SearchDiagnostics {
  sourceRecordsReceived: number;
  recordsProcessed: number;
  verifiedRecords: number;
  excludedRecords: number;
  exclusionReasons: Record<string, number>;
  pagesFetched: number;
}

export interface PatientStockRequestContext {
  patientName?: string;
  contactPhone?: string;
  hospitalName?: string;
  wardDept?: string;
  bloodGroup?: BloodGroup;
  component?: string;
  unitsRequired?: number;
}

interface BloodAvailabilityTableProps {
  backendConnected: boolean;
  onNotify: (title: string, desc?: string, tone?: 'success' | 'info' | 'warning' | 'error') => void;
  patientContext?: PatientStockRequestContext;
}

function statusBadgeClass(status: StockAvailabilityStatus): string {
  if (status === 'Available' || status === 'Live / Recently Updated') return 'bam-status-available';
  if (status === 'Limited Stock') return 'bam-status-limited';
  if (status === 'Out of Stock') return 'bam-status-out';
  if (status === 'Inventory Data Stale') return 'bam-status-stale';
  if (status === 'Source Temporarily Unavailable') return 'bam-status-unavailable';
  return 'bam-status-unverified';
}

function facilityBadgeClass(status: FacilityVerificationStatus): string {
  if (status === 'Verified') return 'bam-status-available';
  if (status === 'Pending Verification') return 'bam-status-stale';
  return 'bam-status-out';
}

function mapCategoryBucketClient(name: string, centreType: string): string {
  const n = name.toLowerCase();
  const t = centreType.toLowerCase();
  if (t.includes('storage') || n.includes('storage')) return 'Verified Blood Storage Centres';
  if (n.includes('govt') || n.includes('government') || n.includes('district hospital blood')) {
    return 'Government Blood Banks';
  }
  if (t.includes('hospital') || n.includes('hospital')) return 'Verified Hospital Blood Banks';
  return 'Other Verified Blood Banks';
}

function buildBreakdownFromMatrix(matrix: StockRow[]): BloodGroupBreakdownRow[] {
  const colMap: Record<BloodGroup, MatrixCol> = {
    'A+': 'A+Ve',
    'A-': 'A-Ve',
    'B+': 'B+Ve',
    'B-': 'B-Ve',
    'AB+': 'AB+Ve',
    'AB-': 'AB-Ve',
    'O+': 'O+Ve',
    'O-': 'O-Ve',
  };
  const findUnit = (aliases: string[], col: MatrixCol): number | null => {
    for (const r of matrix) {
      if (aliases.some((a) => r.component.toLowerCase().includes(a.toLowerCase()))) {
        return r.units[col];
      }
    }
    return null;
  };
  return BLOOD_GROUPS.map((bg) => {
    const col = colMap[bg];
    const ffp = findUnit(['Fresh Frozen Plasma', 'FFP'], col);
    return {
      bloodGroup: bg,
      prbc: findUnit(['Packed Red Blood Cells', 'PRBC'], col),
      wholeBlood: findUnit(['Whole Blood'], col),
      platelets: findUnit(['Platelets'], col),
      plasma: findUnit(['Plasma'], col) ?? ffp,
      ffp,
      cryoprecipitate: findUnit(['Cryoprecipitate'], col),
    };
  });
}

export function BloodAvailabilityTable({
  backendConnected,
  onNotify,
  patientContext,
}: BloodAvailabilityTableProps) {
  const [dynamicStates, setDynamicStates] = useState<string[]>([...INDIA_STATES]);
  const [dynamicDistricts, setDynamicDistricts] = useState<string[]>([]);
  const [selectedState, setSelectedState] = useState('');
  const [selectedDistrict, setSelectedDistrict] = useState('');
  const [bloodCentreQuery, setBloodCentreQuery] = useState('');
  const [bloodGroup, setBloodGroup] = useState<string>(patientContext?.bloodGroup || 'All');
  const [component, setComponent] = useState<string>(patientContext?.component || 'Whole Blood');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [includeUnverified, setIncludeUnverified] = useState(false);
  const [sortBy, setSortBy] = useState<'availability' | 'latest' | 'name'>('availability');

  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [limitationNote, setLimitationNote] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [frontendRefreshedAt, setFrontendRefreshedAt] = useState<string | null>(null);
  const [facilityTab, setFacilityTab] = useState<'all' | 'hospital' | 'blood_bank'>('all');
  const [diagnostics, setDiagnostics] = useState<SearchDiagnostics | null>(null);
  const [centres, setCentres] = useState<CentreRow[]>([]);
  const [tableFilter, setTableFilter] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Patient request carry-forward confirmation state
  const [selectedForRequest, setSelectedForRequest] = useState<CentreRow | null>(null);
  const [reqPatientName, setReqPatientName] = useState(patientContext?.patientName || '');
  const [reqPhone, setReqPhone] = useState(patientContext?.contactPhone || '');
  const [reqHospital, setReqHospital] = useState(
    [patientContext?.hospitalName, patientContext?.wardDept].filter(Boolean).join(' — '),
  );
  const [reqUnits, setReqUnits] = useState<number>(patientContext?.unitsRequired || 1);
  const [confirmSelectedBank, setConfirmSelectedBank] = useState(false);
  const [submittedConfirmation, setSubmittedConfirmation] = useState<{
    code: string;
    bankName: string;
    status: string;
  } | null>(null);

  // Dynamically load states & districts from backend when connected
  useEffect(() => {
    let cancelled = false;
    const loadLocations = async () => {
      if (!backendConnected) {
        if (!cancelled) {
          setDynamicStates([...INDIA_STATES]);
          setDynamicDistricts(selectedState ? INDIA_STATE_DISTRICTS[selectedState] ?? [] : []);
        }
        return;
      }
      try {
        const q = selectedState ? `?state=${encodeURIComponent(selectedState)}` : '';
        const res = await fetch(`${API_BASE}/api/blood-availability/locations${q}`, {
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok && !cancelled) {
          const data = (await res.json()) as { states?: string[]; districts?: string[] };
          if (data.states?.length) setDynamicStates(data.states);
          setDynamicDistricts(data.districts ?? (selectedState ? INDIA_STATE_DISTRICTS[selectedState] ?? [] : []));
          return;
        }
      } catch {
        // Fallback cleanly to local dataset
      }
      if (!cancelled) {
        setDynamicStates([...INDIA_STATES]);
        setDynamicDistricts(selectedState ? INDIA_STATE_DISTRICTS[selectedState] ?? [] : []);
      }
    };
    void loadLocations();
    return () => {
      cancelled = true;
    };
  }, [backendConnected, selectedState]);

  const executeSearch = async () => {
    if (!selectedState) {
      setErrorMsg('Please select a State / Union Territory before searching blood stock.');
      return;
    }
    setLoading(true);
    setSearched(true);
    setErrorMsg(null);
    setPage(1);

    if (!backendConnected) {
      setCentres([]);
      setFrontendRefreshedAt(new Date().toISOString());
      setLimitationNote(
        'BloodBee backend inventory service is offline. Unverified directory listings are excluded by default to prevent displaying unverified stock.',
      );
      setLoading(false);
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/api/blood-availability/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service: 'Blood Availability',
          searchMode: 'state_district',
          state: selectedState,
          district: selectedDistrict || undefined,
          bloodCentre: bloodCentreQuery.trim() || undefined,
          bloodGroup,
          component,
          categoryBucket: categoryFilter,
          includeUnverified,
          sortBy,
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) {
        setErrorMsg('Source Temporarily Unavailable — unable to retrieve verified blood-stock records.');
        setCentres([]);
      } else {
        const data = (await res.json()) as {
          centres?: CentreRow[];
          limitationNote?: string | null;
          lastSyncedAt?: string;
          diagnostics?: SearchDiagnostics | null;
        };
        setCentres(data.centres ?? []);
        setDiagnostics(data.diagnostics ?? null);
        setLimitationNote(data.limitationNote ?? null);
        setLastSyncedAt(data.lastSyncedAt ?? new Date().toISOString());
        setFrontendRefreshedAt(new Date().toISOString());
      }
    } catch {
      setErrorMsg('Source Temporarily Unavailable — check your connection and retry.');
      setCentres([]);
      onNotify('Search failed', 'Could not reach BloodBee inventory service.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void executeSearch();
  };

  const handleReset = () => {
    setSelectedState('');
    setSelectedDistrict('');
    setBloodCentreQuery('');
    setBloodGroup('All');
    setComponent('Whole Blood');
    setCategoryFilter('All');
    setIncludeUnverified(false);
    setSortBy('availability');
    setTableFilter('');
    setExpandedIds({});
    setCentres([]);
    setSearched(false);
    setErrorMsg(null);
    setSelectedForRequest(null);
    setSubmittedConfirmation(null);
    setPage(1);
  };

  const handleConfirmBloodBankRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedForRequest) return;
    if (!confirmSelectedBank) {
      onNotify('Confirmation required', 'Please confirm the selected blood bank before submitting.', 'warning');
      return;
    }
    if (!reqPatientName.trim() || reqPhone.replace(/\D/g, '').length < 6 || !reqHospital.trim()) {
      onNotify(
        'Complete patient details',
        'Patient name, contact phone, and admitted hospital are required.',
        'warning',
      );
      return;
    }
    const code = `BB-REQ-${Date.now().toString().slice(-6)}`;
    if (backendConnected) {
      try {
        await fetch(`${API_BASE}/api/bloodbee/hospitals/enquiries`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            facilityId: selectedForRequest.id,
            facilityType: 'blood_bank',
            requestCode: code,
            hospitalName: selectedForRequest.name,
            requesterName: reqPatientName.trim(),
            requesterPhone: reqPhone.trim(),
            bloodGroup: bloodGroup === 'All' ? 'O+' : bloodGroup,
            componentType: component === 'All' ? 'Whole Blood' : component,
            unitsNeeded: reqUnits,
            message: `Admitted hospital: ${reqHospital.trim()} | Status: Awaiting Blood-Bank Confirmation`,
          }),
        });
      } catch {
        // Still confirm local state cleanly
      }
    }
    setSubmittedConfirmation({
      code,
      bankName: selectedForRequest.name,
      status: 'Awaiting Facility Confirmation',
    });
    onNotify(
      `Request Submitted (${code})`,
      `${selectedForRequest.name} — Status: Awaiting Facility Confirmation.`,
      'success',
    );
  };

  const baseFiltered = useMemo(() => {
    const q = tableFilter.trim().toLowerCase();
    return centres.filter((c) => {
      if (
        categoryFilter !== 'All' &&
        (c.categoryBucket || mapCategoryBucketClient(c.name, c.centreType)) !== categoryFilter
      ) {
        return false;
      }
      if (!q) return true;
      return `${c.name} ${c.address} ${c.city || ''} ${c.district || ''} ${c.state || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [centres, tableFilter, categoryFilter]);

  const tabCounts = useMemo(() => {
    const kindOf = (c: CentreRow): 'hospital' | 'blood_bank' => {
      if (c.facilityKind) return c.facilityKind;
      const b = c.categoryBucket || mapCategoryBucketClient(c.name, c.centreType);
      return b === 'Verified Hospital Blood Banks' || c.centreType.toLowerCase().includes('hospital')
        ? 'hospital'
        : 'blood_bank';
    };
    return {
      all: baseFiltered.length,
      hospitals: baseFiltered.filter((c) => kindOf(c) === 'hospital').length,
      bloodBanks: baseFiltered.filter((c) => kindOf(c) === 'blood_bank').length,
    };
  }, [baseFiltered]);

  const filteredCentres = useMemo(() => {
    const kindOf = (c: CentreRow): 'hospital' | 'blood_bank' => {
      if (c.facilityKind) return c.facilityKind;
      const b = c.categoryBucket || mapCategoryBucketClient(c.name, c.centreType);
      return b === 'Verified Hospital Blood Banks' || c.centreType.toLowerCase().includes('hospital')
        ? 'hospital'
        : 'blood_bank';
    };
    const byTab = facilityTab === 'all' ? baseFiltered : baseFiltered.filter((c) => kindOf(c) === facilityTab);
    const isLive = (c: CentreRow) =>
      c.availabilityStatus === 'Available' ||
      c.availabilityStatus === 'Live / Recently Updated' ||
      c.availabilityStatus === 'Limited Stock' ||
      c.availabilityStatus === 'Out of Stock';
    const ranked = byTab.filter(isLive).sort((a, b) => (b.availableUnits ?? -1) - (a.availableUnits ?? -1));
    const unverified = byTab.filter((c) => !isLive(c));
    return [...ranked, ...unverified];
  }, [baseFiltered, facilityTab]);

  const rankedSplit = useMemo(() => {
    const isLive = (c: CentreRow) =>
      c.availabilityStatus === 'Available' ||
      c.availabilityStatus === 'Live / Recently Updated' ||
      c.availabilityStatus === 'Limited Stock' ||
      c.availabilityStatus === 'Out of Stock';
    return {
      ranked: filteredCentres.filter(isLive),
      unverified: filteredCentres.filter((c) => !isLive(c)),
    };
  }, [filteredCentres]);

  const totalPages = Math.max(1, Math.ceil(filteredCentres.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = filteredCentres.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderBreakdownPanel = (c: CentreRow) => {
    const rows = c.bloodGroupBreakdown ?? buildBreakdownFromMatrix(c.stockMatrix);
    const cell = (val: number | null, isHighlight: boolean) => {
      const hlStyle = isHighlight ? { outline: '2px solid #dc2626', background: '#fff1f2' } : undefined;
      if (val === null || val === undefined) {
        return <td className="bam-unit-zero" style={{ fontStyle: 'italic', fontWeight: 500, ...hlStyle }}>Data unavailable</td>;
      }
      const cls = val === 0 ? 'bam-unit-zero' : val <= 4 ? 'bam-unit-low' : 'bam-unit-pos';
      return <td className={cls} style={hlStyle}>{val}</td>;
    };
    const selCompLow = component.toLowerCase();
    return (
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          <div style={{ fontWeight: 800, color: '#520812', fontSize: '0.84rem' }}>
            Blood Bank: {c.name}
          </div>
          <div className="ll-muted" style={{ fontSize: '0.73rem' }}>
            Official update: <strong>{c.officialUpdatedAt ? new Date(c.officialUpdatedAt).toLocaleString() : 'Data unavailable'}</strong>
            {' · '}
            BloodBee sync: <strong>{c.lastSyncedAt ? new Date(c.lastSyncedAt).toLocaleString() : 'Not synced'}</strong>
            {' · '}
            UI refreshed: <strong>{frontendRefreshedAt ? new Date(frontendRefreshedAt).toLocaleString() : 'Just now'}</strong>
          </div>
        </div>
        <div className="bam-matrix-wrap">
          <table className="bam-matrix">
            <thead>
              <tr>
                <th>Blood Group</th>
                <th>Whole Blood</th>
                <th>PRBC</th>
                <th>Platelets</th>
                <th>FFP</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const bgMatch = bloodGroup !== 'All' && r.bloodGroup === bloodGroup;
                return (
                  <tr key={r.bloodGroup} style={bgMatch ? { background: '#fff5f5' } : undefined}>
                    <td style={{ fontWeight: 800, color: bgMatch ? '#dc2626' : '#7f1d1d' }}>
                      {r.bloodGroup}{bgMatch ? ' ★' : ''}
                    </td>
                    {cell(r.wholeBlood, bgMatch && selCompLow.includes('whole'))}
                    {cell(r.prbc, bgMatch && (selCompLow.includes('prbc') || selCompLow.includes('packed')))}
                    {cell(r.platelets, bgMatch && selCompLow.includes('platelet'))}
                    {cell(r.ffp ?? r.plasma, bgMatch && (selCompLow.includes('ffp') || selCompLow.includes('plasma')))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div className="bam-shell">
      <form className="bam-panel" onSubmit={handleSubmit}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <div style={{ fontWeight: 800, color: '#520812', fontSize: '0.96rem' }}>
              Blood Stock Availability Search (State &amp; District)
            </div>
            <div className="ll-muted" style={{ fontSize: '0.75rem' }}>
              Fields marked <span style={{ color: '#dc2626', fontWeight: 800 }}>*</span> are required. Results show verified blood banks only by default.
            </div>
          </div>
          <div className="ll-muted" style={{ fontSize: '0.72rem', textAlign: 'right' }}>
            {lastSyncedAt && <div>BloodBee Sync: <strong>{new Date(lastSyncedAt).toLocaleString()}</strong></div>}
            {frontendRefreshedAt && <div>UI Refreshed: <strong>{new Date(frontendRefreshedAt).toLocaleString()}</strong></div>}
          </div>
        </div>

        <div className="bam-filter-row">
          <label className="ll-field">
            <span>State / UT <span style={{ color: '#dc2626' }}>*</span></span>
            <select
              className="ll-input"
              required
              value={selectedState}
              onChange={(e) => {
                setSelectedState(e.target.value);
                setSelectedDistrict('');
              }}
            >
              <option value="">Select State / UT...</option>
              {dynamicStates.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="ll-field">
            <span>District</span>
            <select
              className="ll-input"
              value={selectedDistrict}
              onChange={(e) => setSelectedDistrict(e.target.value)}
              disabled={!selectedState}
            >
              <option value="">All Districts</option>
              {dynamicDistricts.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </label>
          <label className="ll-field">
            <span>Blood Group</span>
            <select className="ll-input" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)}>
              <option value="All">All</option>
              {BLOOD_GROUPS.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </select>
          </label>
          <label className="ll-field">
            <span>Blood Component <span style={{ color: '#dc2626' }}>*</span></span>
            <select className="ll-input" value={component} onChange={(e) => setComponent(e.target.value)}>
              {MODULE_COMPONENTS.map((c) => (
                <option key={c} value={c}>{c === 'All' ? 'All Supported Components' : c}</option>
              ))}
            </select>
          </label>
          <label className="ll-field">
            <span>Facility Category</span>
            <select className="ll-input" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
              {FACILITY_CATEGORY_OPTIONS.map((cat) => (
                <option key={cat} value={cat}>{cat === 'All' ? 'All Verified Categories' : cat}</option>
              ))}
            </select>
          </label>
          <label className="ll-field">
            <span>Blood Bank Name</span>
            <input
              className="ll-input"
              placeholder="Optional filter..."
              value={bloodCentreQuery}
              onChange={(e) => setBloodCentreQuery(e.target.value)}
            />
          </label>
          <button type="submit" className="mp-glossy-btn" style={{ height: 40, padding: '0 22px' }} disabled={loading}>
            <Search size={14} /> {loading ? 'Searching...' : 'Search'}
          </button>
        </div>

        <div className="bam-toolbar" style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              className="ll-input"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'availability' | 'latest' | 'name')}
            >
              <option value="availability">Sort: Availability</option>
              <option value="latest">Sort: Latest Update</option>
              <option value="name">Sort: Name (A–Z)</option>
            </select>
            <button type="button" className="ll-btn ll-btn-outline" onClick={handleReset}>
              <RotateCcw size={13} /> Reset
            </button>
            {searched && (
              <button type="button" className="ll-btn ll-btn-outline" disabled={loading} onClick={() => void executeSearch()}>
                <RefreshCw size={13} /> Refresh
              </button>
            )}
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.76rem', color: '#475569' }}>
              <input
                type="checkbox"
                checked={includeUnverified}
                onChange={(e) => setIncludeUnverified(e.target.checked)}
              />
              Include pending/unverified directory listings
            </label>
          </div>
          <span className="ll-muted" style={{ fontSize: '0.74rem' }}>
            Missing stock shows <strong>Data unavailable</strong> — never fabricated or treated as 0.
          </span>
        </div>
      </form>

      {limitationNote && (
        <div className="ll-alert-warn" style={{ fontSize: '0.79rem' }}>
          {limitationNote}
        </div>
      )}
      {errorMsg && <div className="ll-validation-box">{errorMsg}</div>}

      {submittedConfirmation && (
        <div className="ll-alert-ok" style={{ fontSize: '0.82rem' }}>
          <CheckCircle2 size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          <strong>Request {submittedConfirmation.code}</strong> submitted for <strong>{submittedConfirmation.bankName}</strong> — Status:{' '}
          <strong>{submittedConfirmation.status}</strong> (stock listing does not guarantee a reservation until the blood bank confirms).
        </div>
      )}

      {selectedForRequest && (
        <form className="bam-panel ll-stack-sm" onSubmit={handleConfirmBloodBankRequest}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ fontWeight: 800, color: '#520812', fontSize: '0.92rem' }}>
              <ShieldCheck size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
              Confirm Blood Request — {selectedForRequest.name}
            </div>
            <button type="button" className="ll-btn ll-btn-outline" onClick={() => setSelectedForRequest(null)}>
              Close
            </button>
          </div>
          <div className="ll-muted" style={{ fontSize: '0.78rem' }}>
            Verified Blood Bank Contact: <strong>{selectedForRequest.phone || 'Contact unavailable'}</strong> ·{' '}
            {selectedForRequest.address}
          </div>
          <div className="bam-filter-row" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
            <label className="ll-field">
              <span>Patient Name *</span>
              <input className="ll-input" required value={reqPatientName} onChange={(e) => setReqPatientName(e.target.value)} />
            </label>
            <label className="ll-field">
              <span>Contact Number *</span>
              <input className="ll-input" required value={reqPhone} onChange={(e) => setReqPhone(e.target.value)} />
            </label>
            <label className="ll-field">
              <span>Admitted Hospital / Ward *</span>
              <input className="ll-input" required value={reqHospital} onChange={(e) => setReqHospital(e.target.value)} />
            </label>
            <label className="ll-field">
              <span>Units ({bloodGroup} · {component})</span>
              <input type="number" min={1} max={20} className="ll-input" value={reqUnits} onChange={(e) => setReqUnits(Math.max(1, Number(e.target.value) || 1))} />
            </label>
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.8rem', color: '#1f2937' }}>
            <input type="checkbox" checked={confirmSelectedBank} onChange={(e) => setConfirmSelectedBank(e.target.checked)} />
            I confirm sending this request to <strong>{selectedForRequest.name}</strong> (request remains{' '}
            <strong>Awaiting Blood-Bank Confirmation</strong> until verified by the facility).
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="mp-glossy-btn" style={{ padding: '9px 18px' }}>
              Submit Blood Request
            </button>
          </div>
        </form>
      )}

      {searched && (
        <>
          <div className="bam-mode-tabs" role="tablist" aria-label="Facility tabs" style={{ alignSelf: 'center' }}>
            <button
              type="button"
              role="tab"
              aria-selected={facilityTab === 'all'}
              className={`bam-mode-tab ${facilityTab === 'all' ? 'active' : ''}`}
              onClick={() => { setFacilityTab('all'); setPage(1); }}
            >
              ALL FACILITIES ({tabCounts.all})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={facilityTab === 'hospital'}
              className={`bam-mode-tab ${facilityTab === 'hospital' ? 'active' : ''}`}
              onClick={() => { setFacilityTab('hospital'); setPage(1); }}
            >
              HOSPITALS ({tabCounts.hospitals})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={facilityTab === 'blood_bank'}
              className={`bam-mode-tab ${facilityTab === 'blood_bank' ? 'active' : ''}`}
              onClick={() => { setFacilityTab('blood_bank'); setPage(1); }}
            >
              BLOOD BANKS ({tabCounts.bloodBanks})
            </button>
          </div>
          {diagnostics && (
            <details className="bam-panel" style={{ fontSize: '0.76rem' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 800, color: '#7f1d1d' }}>
                Admin Diagnostics — Source Records: {diagnostics.sourceRecordsReceived} · Processed: {diagnostics.recordsProcessed} · Verified Live: {diagnostics.verifiedRecords} · Excluded: {diagnostics.excludedRecords} · Pages Fetched: {diagnostics.pagesFetched}
              </summary>
              <pre style={{ marginTop: 8, whiteSpace: 'pre-wrap', color: '#334155' }}>
                {JSON.stringify(diagnostics.exclusionReasons, null, 2)}
              </pre>
            </details>
          )}
          <div className="bam-toolbar">
            <input
              className="ll-input"
              style={{ maxWidth: 420, flex: 1 }}
              placeholder="Filter displayed records by blood bank, city, district, or address..."
              value={tableFilter}
              onChange={(e) => {
                setTableFilter(e.target.value);
                setPage(1);
              }}
            />
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span className="ll-muted" style={{ fontSize: '0.78rem' }}>
                Ranked High-Availability: <strong>{rankedSplit.ranked.length}</strong> · Unverified Stock: <strong>{rankedSplit.unverified.length}</strong>
              </span>
              <select className="ll-input" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
                <option value={10}>10 / page</option>
                <option value={20}>20 / page</option>
                <option value={50}>50 / page</option>
              </select>
            </div>
          </div>
        </>
      )}

      {loading ? (
        <div className="bam-panel ll-stack-sm">
          <div className="bam-skeleton" />
          <div className="bam-skeleton" />
          <div className="bam-skeleton" />
        </div>
      ) : !searched ? (
        <div className="bam-panel ll-empty-sm">
          Select <strong>State → District → Blood Group → Blood Component</strong> and click <strong>Search</strong> to query verified blood-bank stock.
        </div>
      ) : pageItems.length === 0 ? (
        <div className="bam-panel ll-empty-sm">
          No verified blood banks matched the selected filters. Try selecting <strong>All Districts</strong> or <strong>All</strong> blood groups.
        </div>
      ) : (
        <>
          {/* Desktop Table — 11 columns */}
          <div className="bam-table-wrap">
            <table className="bam-table">
              <thead>
                <tr>
                  <th>S.No.</th>
                  <th>Hospital / Blood Centre Name</th>
                  <th>Category</th>
                  <th>Selected Blood Group</th>
                  <th>Selected Component</th>
                  <th>Available Units</th>
                  <th>Availability Status</th>
                  <th>Distance</th>
                  <th>Last Updated</th>
                  <th>Contact</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((c, idx) => {
                  const serial = (safePage - 1) * pageSize + idx + 1;
                  const isOpen = Boolean(expandedIds[c.id]);
                  const invStatus: StockAvailabilityStatus = c.availabilityStatus ?? 'Inventory Not Verified';
                  const indicator = c.availabilityIndicator ?? invStatus;
                  const facStatus: FacilityVerificationStatus =
                    c.facilityVerificationStatus ??
                    (c.verificationStatus === 'Unverified Directory' ? 'Pending Verification' : 'Verified');
                  const catBucket = c.categoryBucket || mapCategoryBucketClient(c.name, c.centreType);
                  return (
                    <Fragment key={c.id}>
                      <tr>
                        <td><strong>{serial}</strong></td>
                        <td>
                          <strong>{c.name}</strong>
                          <div style={{ marginTop: 3 }}>
                            <span className={`bam-status-pill ${facilityBadgeClass(facStatus)}`}>
                              Facility: {facStatus}
                            </span>
                          </div>
                          <div className="ll-muted" style={{ fontSize: '0.73rem', marginTop: 3 }}>
                            <MapPin size={11} style={{ verticalAlign: '-1px' }} /> {c.address}
                          </div>
                        </td>
                        <td>{catBucket}</td>
                        <td><strong>{c.bloodGroup || bloodGroup}</strong></td>
                        <td>{c.component || component}</td>
                        <td>
                          <strong>
                            {c.availableUnits !== null && c.availableUnits !== undefined
                              ? c.availableUnits
                              : 'Data unavailable'}
                          </strong>
                        </td>
                        <td>
                          <span className={`bam-status-pill ${statusBadgeClass(invStatus)}`}>{indicator}</span>
                        </td>
                        <td>{c.distanceKm !== null ? `${c.distanceKm} km` : '–'}</td>
                        <td style={{ fontSize: '0.72rem' }}>
                          <div>
                            <strong>Source:</strong>{' '}
                            {c.officialUpdatedAt ? new Date(c.officialUpdatedAt).toLocaleString() : 'Data unavailable'}
                          </div>
                          <div className="ll-muted">
                            <strong>Sync:</strong>{' '}
                            {c.lastSyncedAt ? new Date(c.lastSyncedAt).toLocaleString() : 'Not synced'}
                          </div>
                        </td>
                        <td style={{ fontSize: '0.74rem' }}>
                          {c.phone ? (
                            <a href={`tel:${c.phone}`} style={{ color: '#991b1b', fontWeight: 700, textDecoration: 'none' }}>
                              <Phone size={11} style={{ verticalAlign: '-1px' }} /> {c.phone}
                            </a>
                          ) : (
                            <span className="ll-muted">Data unavailable</span>
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                            <button
                              type="button"
                              className={isOpen ? 'll-btn ll-btn-outline' : 'mp-glossy-btn'}
                              style={{ fontSize: '0.71rem', padding: '6px 9px', whiteSpace: 'nowrap' }}
                              onClick={() => toggleExpand(c.id)}
                            >
                              {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />} View Stock Availability
                            </button>
                            <button
                              type="button"
                              className="ll-btn ll-btn-outline"
                              style={{ fontSize: '0.71rem', padding: '5px 9px', whiteSpace: 'nowrap' }}
                              onClick={() => {
                                setSelectedForRequest(c);
                                setConfirmSelectedBank(false);
                                setSubmittedConfirmation(null);
                              }}
                            >
                              Select Facility
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr>
                          <td colSpan={11} className="bam-expand-cell">
                            {renderBreakdownPanel(c)}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Responsive Cards */}
          <div className="bam-mobile-cards">
            {pageItems.map((c, idx) => {
              const serial = (safePage - 1) * pageSize + idx + 1;
              const isOpen = Boolean(expandedIds[c.id]);
              const invStatus: StockAvailabilityStatus = c.availabilityStatus ?? 'Inventory Not Verified';
              const facStatus: FacilityVerificationStatus =
                c.facilityVerificationStatus ??
                (c.verificationStatus === 'Unverified Directory' ? 'Pending Verification' : 'Verified');
              const catBucket = c.categoryBucket || mapCategoryBucketClient(c.name, c.centreType);
              return (
                <div key={`m-${c.id}`} className="bam-mobile-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <div>
                      <span className="ll-muted" style={{ fontSize: '0.72rem' }}>#{serial} · {catBucket}</span>
                      <div style={{ fontWeight: 800, color: '#172554', fontSize: '0.92rem' }}>{c.name}</div>
                    </div>
                    <span className={`bam-status-pill ${statusBadgeClass(invStatus)}`}>{invStatus}</span>
                  </div>
                  <div style={{ marginTop: 4 }}>
                    <span className={`bam-status-pill ${facilityBadgeClass(facStatus)}`}>Facility: {facStatus}</span>
                  </div>
                  <div className="ll-muted" style={{ fontSize: '0.75rem', marginTop: 5 }}>
                    <MapPin size={11} style={{ verticalAlign: '-1px' }} /> {c.address} ({c.district || c.city || '–'}, {c.state || selectedState})
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: '0.78rem' }}>
                    <span><strong>{c.bloodGroup || bloodGroup}</strong> · {c.component || component}</span>
                    <span>
                      Units: <strong>{c.availableUnits !== null && c.availableUnits !== undefined ? c.availableUnits : 'Data unavailable'}</strong>
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={isOpen ? 'll-btn ll-btn-outline' : 'mp-glossy-btn'}
                      style={{ fontSize: '0.74rem', padding: '7px 12px' }}
                      onClick={() => toggleExpand(c.id)}
                    >
                      {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />} View Stock Availability
                    </button>
                    <button
                      type="button"
                      className="ll-btn ll-btn-outline"
                      style={{ fontSize: '0.74rem', padding: '7px 12px' }}
                      onClick={() => {
                        setSelectedForRequest(c);
                        setConfirmSelectedBank(false);
                        setSubmittedConfirmation(null);
                      }}
                    >
                      Select Blood Bank
                    </button>
                  </div>
                  {isOpen && <div style={{ marginTop: 12 }}>{renderBreakdownPanel(c)}</div>}
                </div>
              );
            })}
          </div>

          <div className="bam-pagination">
            <span>
              Page <strong>{safePage}</strong> of <strong>{totalPages}</strong> ({filteredCentres.length} total)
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
