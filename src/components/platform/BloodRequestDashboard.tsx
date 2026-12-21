import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Droplets,
  LayoutGrid,
  MapPin,
  Phone,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import {
  BLOOD_GROUPS,
  type BloodFacility,
  type BloodGroup,
  type PublicDonorMarker,
} from '../../types/bloodlink';
import type { SavedBloodRequestDraft } from '../../types/platform';
import {
  COUNTRY_CODES,
  EMERGENCY_LEVEL_META,
  createPatientRecord,
  getPatientCompletionPercent,
  getPatientMissingFields,
  type PatientEmergencyLevel,
  type PatientMatchResult,
  type PatientRequestRecord,
} from '../../types/multiPatient';
import { getCompatibleDonorGroups } from '../../services/compatibility';

const MAX_PATIENTS = 12;

interface BloodRequestDashboardProps {
  patients: PatientRequestRecord[];
  onPatientsChange: (next: PatientRequestRecord[]) => void;
  facilities: BloodFacility[];
  donors: PublicDonorMarker[];
  gpsLabel: string | null;
  onSaveAndMatch: (next: SavedBloodRequestDraft, navigateToMain: boolean) => void;
  onRegisterQuickDonor: (payload: {
    fullName: string;
    bloodGroup: BloodGroup;
    phone: string;
    available: boolean;
    preferredContactMethod: string;
  }) => void;
  onNotify?: (title: string, desc?: string, tone?: 'success' | 'info' | 'warning' | 'error') => void;
}

function runIndependentMatching(
  allPatients: PatientRequestRecord[],
  facilities: BloodFacility[],
  donors: PublicDonorMarker[],
): PatientRequestRecord[] {
  // Prioritize Critical -> High -> Moderate -> Normal; prevent silent donor double-assignment
  const orderedIndices = allPatients
    .map((p, idx) => ({ idx, rank: EMERGENCY_LEVEL_META[p.emergencyLevel].rank }))
    .sort((a, b) => a.rank - b.rank)
    .map((x) => x.idx);

  const usedDonorIds = new Set<string>();
  const next = allPatients.map((p) => ({ ...p }));

  for (const idx of orderedIndices) {
    const p = next[idx];
    const missing = getPatientMissingFields(p);
    if (missing.length > 0) {
      next[idx] = {
        ...p,
        matchResult: {
          evaluatedAt: new Date().toISOString(),
          bloodGroup: p.bloodGroup,
          compatibleGroups: getCompatibleDonorGroups(p.bloodGroup),
          unitsRequested: p.unitsNeeded,
          compatibleDonorsFound: 0,
          assignedDonorIds: [],
          donorConflictAvoided: 0,
          nearbyBanks: [],
          nearestDistanceKm: null,
          status: 'Pending',
          note: `Missing required fields: ${missing.join(', ')}.`,
        },
      };
      continue;
    }

    const compat = getCompatibleDonorGroups(p.bloodGroup);
    const eligibleDonors = donors.filter(
      (d) => compat.includes(d.bloodGroup) && d.eligibleNow,
    );

    const assigned: string[] = [];
    let conflictsAvoided = 0;
    for (const d of eligibleDonors) {
      if (usedDonorIds.has(d.id)) {
        conflictsAvoided += 1;
        continue;
      }
      if (assigned.length < p.unitsNeeded) {
        assigned.push(d.id);
        usedDonorIds.add(d.id);
      }
    }

    const rankedBanks = [...facilities]
      .filter((f) => f.kind !== 'hospital')
      .map((f) => {
        const verifiedStockUnits = f.inventory
          .filter((inv) => inv.status === 'verified' && compat.includes(inv.bloodGroup))
          .reduce((sum, inv) => sum + inv.unitsAvailable, 0);
        return {
          id: f.id,
          name: f.name,
          distanceKm: f.distanceKm,
          phone: f.phone,
          verifiedStockUnits,
          inventoryState: f.inventoryState,
        };
      })
      .sort((a, b) => {
        if (b.verifiedStockUnits !== a.verifiedStockUnits) {
          return b.verifiedStockUnits - a.verifiedStockUnits;
        }
        return a.distanceKm - b.distanceKm;
      })
      .slice(0, 3);

    const verifiedUnitsTotal = rankedBanks.reduce((s, b) => s + b.verifiedStockUnits, 0);
    const totalCoverage = verifiedUnitsTotal + assigned.length;
    const status: PatientMatchResult['status'] =
      totalCoverage >= p.unitsNeeded
        ? 'Complete'
        : totalCoverage > 0
          ? 'Partial'
          : 'Insufficient';

    const note =
      totalCoverage === 0
        ? rankedBanks.length > 0
          ? 'No live verified donor/stock feed yet — call nearby real blood banks directly.'
          : 'Connect GPS/search location on the Main Dashboard or live PostgreSQL for real donor & stock discovery.'
        : conflictsAvoided > 0
          ? `${conflictsAvoided} donor(s) reserved for higher-priority patients to prevent double allocation.`
          : 'Recommendations generated from live connected data. Confirm clinically with transfusion services.';

    next[idx] = {
      ...p,
      saved: true,
      matchResult: {
        evaluatedAt: new Date().toISOString(),
        bloodGroup: p.bloodGroup,
        compatibleGroups: compat,
        unitsRequested: p.unitsNeeded,
        compatibleDonorsFound: assigned.length,
        assignedDonorIds: assigned,
        donorConflictAvoided: conflictsAvoided,
        nearbyBanks: rankedBanks,
        nearestDistanceKm: rankedBanks[0]?.distanceKm ?? null,
        status,
        note,
      },
    };
  }

  return next;
}

export function BloodRequestDashboard({
  patients,
  onPatientsChange,
  facilities,
  donors,
  gpsLabel,
  onSaveAndMatch,
  onRegisterQuickDonor,
  onNotify,
}: BloodRequestDashboardProps) {
  const [activeWorkspace, setActiveWorkspace] = useState<'none' | 'request' | 'donor'>('none');
  const [activePatientId, setActivePatientId] = useState<string>(() => patients[0]?.id ?? '');
  const [showOverview, setShowOverview] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  // Quick Donor form state
  const [donorName, setDonorName] = useState('');
  const [donorBg, setDonorBg] = useState<BloodGroup>('O+');
  const [donorPhone, setDonorPhone] = useState('');
  const [donorAvail, setDonorAvail] = useState<'Available' | 'Unavailable'>('Available');
  const [contactMethod, setContactMethod] = useState('Phone Call');
  const [donorConsent, setDonorConsent] = useState(false);
  const [donorMsg, setDonorMsg] = useState<string | null>(null);

  const selectedPatient = useMemo(
    () => patients.find((p) => p.id === activePatientId) ?? patients[0],
    [activePatientId, patients],
  );

  const updateSelected = (patch: Partial<PatientRequestRecord>) => {
    if (!selectedPatient) return;
    setValidationErrors([]);
    onPatientsChange(
      patients.map((p) =>
        p.id === selectedPatient.id
          ? { ...p, ...patch, updatedAt: new Date().toISOString() }
          : p,
      ),
    );
  };

  const handleAddPatient = () => {
    if (patients.length >= MAX_PATIENTS) {
      onNotify?.(`Maximum ${MAX_PATIENTS} patients per session`, undefined, 'warning');
      return;
    }
    const nextIdx = patients.length + 1;
    const fresh = createPatientRecord(nextIdx);
    onPatientsChange([...patients, fresh]);
    setActivePatientId(fresh.id);
    setShowOverview(false);
    setStatusBanner(`Added ${fresh.label} (${fresh.id}). Enter their independent blood request below.`);
  };

  const handleDuplicatePatient = () => {
    if (!selectedPatient || patients.length >= MAX_PATIENTS) return;
    const nextIdx = patients.length + 1;
    const copy = createPatientRecord(nextIdx, {
      ...selectedPatient,
      id: undefined,
      label: `Patient ${nextIdx}`,
      patientName: selectedPatient.patientName ? `${selectedPatient.patientName} (Copy)` : '',
      saved: false,
      matchResult: null,
    });
    onPatientsChange([...patients, copy]);
    setActivePatientId(copy.id);
    setShowOverview(false);
    setStatusBanner(`Duplicated details into ${copy.label}. Review and edit before saving.`);
  };

  const handleConfirmRemove = (id: string) => {
    if (patients.length <= 1) {
      onNotify?.('At least one patient record is required', undefined, 'warning');
      setConfirmDeleteId(null);
      return;
    }
    const remaining = patients.filter((p) => p.id !== id);
    onPatientsChange(remaining);
    if (activePatientId === id) {
      setActivePatientId(remaining[0].id);
    }
    setConfirmDeleteId(null);
    setStatusBanner('Patient request removed safely.');
  };

  const handleSaveAllPatients = () => {
    const updated = patients.map((p) => {
      const missing = getPatientMissingFields(p);
      return { ...p, saved: missing.length === 0, updatedAt: new Date().toISOString() };
    });
    const incomplete = updated.filter((p) => !p.saved);
    onPatientsChange(updated);
    if (incomplete.length > 0) {
      setValidationErrors(
        incomplete.map((p) => `${p.label}: missing ${getPatientMissingFields(p).join(', ')}`),
      );
      setStatusBanner(null);
    } else {
      setValidationErrors([]);
      setStatusBanner(`Saved all ${updated.length} patient request(s). You can now run AI Donor Matching.`);
      onNotify?.(`Saved ${updated.length} patient request(s)`, undefined, 'success');
    }
  };

  const handleRunMatchingAll = () => {
    const matched = runIndependentMatching(patients, facilities, donors);
    onPatientsChange(matched);
    const completeCount = matched.filter((p) => p.matchResult?.status === 'Complete').length;
    setValidationErrors([]);
    setStatusBanner(
      `AI matching evaluated ${matched.length} patient(s) independently in priority order (${completeCount} complete match).`,
    );
    setShowOverview(true);
  };

  const handleContinue = () => {
    if (!selectedPatient) return;
    const missing = getPatientMissingFields(selectedPatient);
    if (missing.length > 0) {
      setValidationErrors([`${selectedPatient.label}: missing ${missing.join(', ')}`]);
      return;
    }
    const matched = runIndependentMatching(patients, facilities, donors);
    onPatientsChange(matched);
    const activeMatched = matched.find((p) => p.id === selectedPatient.id) ?? selectedPatient;
    onSaveAndMatch(
      {
        bloodGroup: activeMatched.bloodGroup,
        unitsNeeded: activeMatched.unitsNeeded,
        urgency:
          activeMatched.emergencyLevel === 'Critical'
            ? 'Critical'
            : activeMatched.emergencyLevel === 'Normal'
              ? 'Normal'
              : 'Urgent',
        hospitalChoice: activeMatched.hospitalChoice,
        hospitalName: activeMatched.hospitalName,
        contactPhone: `${activeMatched.countryCode} ${activeMatched.contactPhone}`.trim(),
        locationLabel: activeMatched.hospitalLocation || gpsLabel || activeMatched.hospitalName,
        submitted: true,
        status:
          activeMatched.matchResult?.status === 'Complete'
            ? 'Matched'
            : 'Pending',
        updatedAt: new Date().toISOString(),
      },
      true,
    );
  };

  const handleQuickDonorSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!donorName.trim() || donorPhone.replace(/\D/g, '').length < 6) {
      setDonorMsg('Please enter your name and a valid contact number.');
      return;
    }
    if (!donorConsent) {
      setDonorMsg('Please confirm consent before saving your preferences.');
      return;
    }
    onRegisterQuickDonor({
      fullName: donorName.trim(),
      bloodGroup: donorBg,
      phone: donorPhone.trim(),
      available: donorAvail === 'Available',
      preferredContactMethod: contactMethod,
    });
    setDonorMsg('Quick donor profile saved! You can switch to Request Blood or go back.');
  };

  // Consolidated Summary Metrics
  const summary = useMemo(() => {
    const totalUnits = patients.reduce((s, p) => s + (Number(p.unitsNeeded) || 0), 0);
    const totalDonors = patients.reduce(
      (s, p) => s + (p.matchResult?.compatibleDonorsFound ?? 0),
      0,
    );
    const complete = patients.filter((p) => p.matchResult?.status === 'Complete').length;
    const awaiting = patients.filter(
      (p) => !p.matchResult || p.matchResult.status === 'Pending' || p.matchResult.status === 'Partial',
    ).length;
    const urgent = patients.filter(
      (p) =>
        p.emergencyLevel === 'Critical' && p.matchResult?.status !== 'Complete',
    ).length;
    return { totalUnits, totalDonors, complete, awaiting, urgent };
  }, [patients]);

  const compatibleGroups = useMemo(
    () => (selectedPatient ? getCompatibleDonorGroups(selectedPatient.bloodGroup) : []),
    [selectedPatient],
  );
  const completionPct = selectedPatient ? getPatientCompletionPercent(selectedPatient) : 0;
  const currentMissing = selectedPatient ? getPatientMissingFields(selectedPatient) : [];

  return (
    <div className="ll-qr-stage">
      <div className="ll-qr-stage-inner">
        {activeWorkspace === 'none' ? (
          <>
            <div className="ll-ws-header">
              <div className="ll-bloodbee-brand">
                <span className="ll-bloodbee-title">BLOODBEE</span>
                <p className="ll-bloodbee-tagline">Connecting Donors. Saving Lives.</p>
                <span className="ll-bloodbee-caption">
                  AI-POWERED BLOOD DONATION &amp; EMERGENCY NETWORK
                </span>
              </div>
            </div>

            <div className="ll-ws-grid" role="group" aria-label="Workspace selection">
              <button
                type="button"
                className="ll-ws-card ll-ws-card-request"
                onClick={() => setActiveWorkspace('request')}
              >
                <div className="ll-ws-icon-wrap ll-ws-icon-crimson" aria-hidden="true">
                  <svg viewBox="0 0 64 64" width="44" height="44" fill="none">
                    <path
                      d="M32 7C32 7 14 27.2 14 40.5C14 50.4 22.1 58 32 58C41.9 58 50 50.4 50 40.5C50 27.2 32 7 32 7Z"
                      fill="rgba(255,255,255,0.95)"
                    />
                    <path
                      d="M32 30V48M23 39H41"
                      stroke="#dc2626"
                      strokeWidth="5.2"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
                <span className="ll-ws-title">REQUEST BLOOD</span>
                <p className="ll-ws-desc">
                  Submit an emergency blood requirement and discover compatible donors and nearby blood banks.
                </p>
                <span className="ll-ws-cta">
                  ENTER WORKSPACE <ArrowRight size={17} className="ll-ws-arrow" />
                </span>
              </button>

              <button
                type="button"
                className="ll-ws-card ll-ws-card-donor"
                onClick={() => setActiveWorkspace('donor')}
              >
                <div className="ll-ws-icon-wrap ll-ws-icon-rose" aria-hidden="true">
                  <svg viewBox="0 0 64 64" width="46" height="46" fill="none">
                    <circle cx="24" cy="20" r="8" fill="#ffffff" />
                    <path
                      d="M10 47.5C10 37.5 16.5 30.8 24 30.8C30.4 30.8 35.8 35 37.4 41.2C36 43 35.2 45.2 35.2 47.6V49.2H13.4C11.5 49.2 10 48.5 10 47.5Z"
                      fill="#ffffff"
                    />
                    <path
                      d="M24 44.2C24 44.2 19.3 41.1 19.3 38C19.3 36.4 20.6 35.2 22.1 35.2C23 35.2 23.6 35.6 24 36.2C24.4 35.6 25 35.2 25.9 35.2C27.4 35.2 28.7 36.4 28.7 38C28.7 41.1 24 44.2 24 44.2Z"
                      fill="#e11d48"
                    />
                    <path
                      d="M45.5 22.5C45.5 22.5 36.5 33.8 36.5 40.1C36.5 45.2 40.5 49.2 45.5 49.2C50.5 49.2 54.5 45.2 54.5 40.1C54.5 33.8 45.5 22.5 45.5 22.5Z"
                      fill="rgba(255,255,255,0.96)"
                    />
                    <path
                      d="M45.5 35.4V43.6M41.4 39.5H49.6"
                      stroke="#be123c"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
                <span className="ll-ws-title">QUICK DONOR</span>
                <p className="ll-ws-desc">
                  Register as a blood donor and help patients find compatible blood donors nearby.
                </p>
                <span className="ll-ws-cta ll-ws-cta-rose">
                  ENTER WORKSPACE <ArrowRight size={17} className="ll-ws-arrow" />
                </span>
              </button>
            </div>
          </>
        ) : (
          <div className="ll-ws-form-wrap" style={{ maxWidth: 1020 }}>
            <div className="ll-ws-topbar">
              <button
                type="button"
                className="ll-ws-back-btn"
                onClick={() => setActiveWorkspace('none')}
              >
                <ArrowLeft size={16} /> Back to Workspaces
              </button>
              <span className="ll-ws-active-pill">
                {activeWorkspace === 'request'
                  ? `MULTI-PATIENT REQUEST WORKSPACE (${patients.length})`
                  : 'QUICK DONOR WORKSPACE'}
              </span>
            </div>

            {activeWorkspace === 'request' && selectedPatient ? (
              <div className="mp-shell">
                {/* Consolidated KPI Summary */}
                <div className="mp-summary-grid">
                  <div className="mp-kpi"><span>Total Patients</span><strong>{patients.length}</strong></div>
                  <div className="mp-kpi"><span>Units Requested</span><strong>{summary.totalUnits}</strong></div>
                  <div className="mp-kpi ok"><span>Donors Matched</span><strong>{summary.totalDonors}</strong></div>
                  <div className="mp-kpi ok"><span>Complete Matches</span><strong>{summary.complete}</strong></div>
                  <div className="mp-kpi warn"><span>Awaiting Donors</span><strong>{summary.awaiting}</strong></div>
                  <div className="mp-kpi"><span>Urgent Attention</span><strong>{summary.urgent}</strong></div>
                </div>

                {/* Patient Management Navigation Bar */}
                <div className="mp-switcher-card">
                  <div className="mp-switcher-head">
                    <span className="mp-switcher-title">
                      <Users size={16} /> Patient Management (Multi-Patient)
                    </span>
                    <div className="mp-action-group">
                      <button
                        type="button"
                        className="mp-glossy-secondary"
                        onClick={() => setShowOverview((v) => !v)}
                      >
                        <LayoutGrid size={14} /> {showOverview ? 'Back to Editor' : 'All Patients Overview'}
                      </button>
                      <button type="button" className="mp-glossy-btn" onClick={handleAddPatient}>
                        <Plus size={15} /> Add Patient
                      </button>
                    </div>
                  </div>

                  <div className="mp-tabs-row" role="tablist" aria-label="Patients list">
                    {patients.map((p) => {
                      const st = p.matchResult?.status ?? 'Pending';
                      const pct = getPatientCompletionPercent(p);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          role="tab"
                          aria-selected={!showOverview && p.id === selectedPatient.id}
                          className={`mp-patient-tab ${!showOverview && p.id === selectedPatient.id ? 'active' : ''}`}
                          onClick={() => {
                            setActivePatientId(p.id);
                            setShowOverview(false);
                          }}
                        >
                          <div className="mp-pt-top">
                            <strong>{p.label}</strong>
                            <span className={`mp-pt-status mp-st-${st.toLowerCase()}`}>{st}</span>
                          </div>
                          <span className="mp-pt-meta">
                            {p.bloodGroup} · {p.unitsNeeded}u · {p.emergencyLevel} · {pct}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {statusBanner && <div className="ll-alert-ok">{statusBanner}</div>}
                {validationErrors.length > 0 && (
                  <div className="ll-validation-box" role="alert">
                    {validationErrors.map((err) => (
                      <div key={err}>• {err}</div>
                    ))}
                  </div>
                )}

                {showOverview ? (
                  <div className="mp-section">
                    <div className="mp-section-head">
                      <h3 className="mp-section-title">
                        <Activity size={16} color="#a80f20" /> All Patients Overview &amp; Priority Matching Results
                      </h3>
                      <span className="mp-sec-badge">Priority: Critical → High → Moderate → Normal</span>
                    </div>

                    <div className="ll-stack-sm">
                      {[...patients]
                        .sort(
                          (a, b) =>
                            EMERGENCY_LEVEL_META[a.emergencyLevel].rank -
                            EMERGENCY_LEVEL_META[b.emergencyLevel].rank,
                        )
                        .map((p) => {
                          const res = p.matchResult;
                          const st = res?.status ?? 'Pending';
                          return (
                            <div key={p.id} className="ll-donor-row" style={{ alignItems: 'flex-start' }}>
                              <div style={{ flex: 1 }}>
                                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                                  <strong>{p.label}</strong>
                                  <code style={{ fontSize: '0.72rem', color: '#64748b' }}>{p.id}</code>
                                  <span className="ll-blood-pill">{p.bloodGroup}</span>
                                  <span className={`mp-pt-status mp-st-${st.toLowerCase()}`}>{st}</span>
                                  <span className="ll-badge ll-badge-navy">{p.emergencyLevel}</span>
                                </div>
                                <div className="ll-muted" style={{ fontSize: '0.78rem', marginTop: 4 }}>
                                  {p.unitsNeeded} unit(s) · {p.hospitalName || 'Hospital not set'} ·{' '}
                                  Compatible: {getCompatibleDonorGroups(p.bloodGroup).join(', ')}
                                </div>
                                {res && (
                                  <div className="ll-muted" style={{ fontSize: '0.76rem', marginTop: 4 }}>
                                    Donors matched: <strong>{res.compatibleDonorsFound}</strong> · Nearby banks:{' '}
                                    <strong>{res.nearbyBanks.length}</strong>
                                    {res.nearestDistanceKm !== null
                                      ? ` · Nearest: ${res.nearestDistanceKm.toFixed(1)} km`
                                      : ''}{' '}
                                    — {res.note}
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                className="mp-glossy-secondary"
                                onClick={() => {
                                  setActivePatientId(p.id);
                                  setShowOverview(false);
                                }}
                              >
                                Edit Patient
                              </button>
                            </div>
                          );
                        })}
                    </div>

                    <div className="mp-action-bar" style={{ marginTop: 14 }}>
                      <button type="button" className="mp-glossy-secondary" onClick={() => setShowOverview(false)}>
                        ← Edit Selected Patient
                      </button>
                      <div className="mp-action-group">
                        <button type="button" className="mp-glossy-btn" onClick={handleRunMatchingAll}>
                          <Sparkles size={15} /> Run AI Matching for All Patients
                        </button>
                        <button type="button" className="mp-glossy-btn" onClick={handleContinue}>
                          Continue to Main Dashboard <ArrowRight size={16} className="mp-arrow" />
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="ll-card ll-req-shell" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    {/* Completion Progress Indicator */}
                    <div className="mp-progress-card">
                      <div className="mp-progress-head">
                        <span>
                          {selectedPatient.label} ({selectedPatient.id}) — Form Completion
                        </span>
                        <strong>{completionPct}%</strong>
                      </div>
                      <div className="mp-progress-track">
                        <div className="mp-progress-fill" style={{ width: `${completionPct}%` }} />
                      </div>
                      <div className="mp-step-pills">
                        <span className={`mp-step-pill ${selectedPatient.bloodGroup ? 'done' : 'active'}`}>A. Blood</span>
                        <span className={`mp-step-pill ${selectedPatient.hospitalName.trim() ? 'done' : ''}`}>B. Hospital</span>
                        <span className={`mp-step-pill ${selectedPatient.contactPhone.replace(/\D/g, '').length >= 6 ? 'done' : ''}`}>C. Contact</span>
                        <span className={`mp-step-pill ${currentMissing.length === 0 ? 'done' : ''}`}>D. Review</span>
                      </div>
                    </div>

                    {confirmDeleteId === selectedPatient.id && (
                      <div className="mp-confirm-bar" role="alertdialog" aria-label="Confirm remove patient">
                        <span>Remove <strong>{selectedPatient.label}</strong> and its entered details?</span>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button type="button" className="mp-glossy-secondary" onClick={() => setConfirmDeleteId(null)}>
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="mp-glossy-btn"
                            onClick={() => handleConfirmRemove(selectedPatient.id)}
                          >
                            Yes, Remove
                          </button>
                        </div>
                      </div>
                    )}

                    {/* SECTION A: Blood Requirement */}
                    <div className="mp-section">
                      <div className="mp-section-head">
                        <h3 className="mp-section-title">
                          <Droplets size={16} color="#e51b2b" /> Section A — Blood Requirement
                        </h3>
                        <span className="mp-sec-badge">Required</span>
                      </div>

                      <div className="ll-bg-select-grid" role="group" aria-label="Select required blood group">
                        {BLOOD_GROUPS.map((bg) => (
                          <button
                            key={bg}
                            type="button"
                            className={`ll-bg-card ${selectedPatient.bloodGroup === bg ? 'active' : ''}`}
                            onClick={() => updateSelected({ bloodGroup: bg })}
                          >
                            <Droplets size={15} />
                            <span>{bg}</span>
                          </button>
                        ))}
                      </div>
                      <span className="mp-help">
                        Compatible donor groups for <strong>{selectedPatient.bloodGroup}</strong>: {compatibleGroups.join(', ')} (confirm final cross-match with transfusion lab).
                      </span>

                      <div style={{ marginTop: 14 }}>
                        <label className="ll-field">
                          <span>Units Needed *</span>
                          <div className="mp-units-stepper">
                            <button
                              type="button"
                              className="mp-units-btn"
                              aria-label="Decrease units"
                              onClick={() => updateSelected({ unitsNeeded: Math.max(1, selectedPatient.unitsNeeded - 1) })}
                            >
                              −
                            </button>
                            <input
                              type="number"
                              min={1}
                              max={50}
                              className="mp-units-input"
                              value={selectedPatient.unitsNeeded}
                              onChange={(e) =>
                                updateSelected({ unitsNeeded: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })
                              }
                            />
                            <button
                              type="button"
                              className="mp-units-btn"
                              aria-label="Increase units"
                              onClick={() => updateSelected({ unitsNeeded: Math.min(50, selectedPatient.unitsNeeded + 1) })}
                            >
                              +
                            </button>
                          </div>
                          <span className="mp-help">1 unit ≈ 350–450 mL whole blood or packed red cells.</span>
                        </label>
                      </div>

                      <div style={{ marginTop: 14 }}>
                        <div className="ll-field-label">Emergency Level *</div>
                        <div className="mp-urg-grid">
                          {(['Critical', 'High', 'Moderate', 'Normal'] as PatientEmergencyLevel[]).map((lvl) => (
                            <button
                              key={lvl}
                              type="button"
                              className={`mp-urg-card ${selectedPatient.emergencyLevel === lvl ? 'active' : ''}`}
                              onClick={() => updateSelected({ emergencyLevel: lvl })}
                            >
                              <strong style={{ color: EMERGENCY_LEVEL_META[lvl].color }}>{lvl}</strong>
                              <span>{EMERGENCY_LEVEL_META[lvl].desc}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* SECTION B: Hospital Information */}
                    <div className="mp-section">
                      <div className="mp-section-head">
                        <h3 className="mp-section-title">
                          <Building2 size={16} color="#a80f20" /> Section B — Hospital Information
                        </h3>
                        <span className="mp-sec-badge">Location</span>
                      </div>

                      <div className="ll-gps-pill" style={{ marginBottom: 10 }}>
                        <MapPin size={14} />
                        <span>
                          {gpsLabel
                            ? `Detected GPS location: ${gpsLabel}`
                            : 'No GPS detected yet — enter hospital name or area below.'}
                        </span>
                      </div>

                      <div className="ll-split-2">
                        <label className="ll-field">
                          <span>Select Nearby Hospital (Optional)</span>
                          <select
                            className="ll-input"
                            value={selectedPatient.hospitalChoice}
                            onChange={(e) => {
                              const v = e.target.value;
                              const fac = facilities.find((f) => f.name === v);
                              updateSelected({
                                hospitalChoice: v,
                                hospitalName: v === '(Enter hospital manually)' ? selectedPatient.hospitalName : v,
                                hospitalLocation: fac?.address ?? selectedPatient.hospitalLocation,
                              });
                            }}
                          >
                            <option value="(Enter hospital manually)">(Enter hospital manually)</option>
                            {facilities.slice(0, 30).map((f) => (
                              <option key={f.id} value={f.name}>
                                {f.name}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="ll-field">
                          <span>Hospital Name *</span>
                          <input
                            className="ll-input"
                            placeholder="e.g. City General Hospital"
                            value={selectedPatient.hospitalName}
                            onChange={(e) =>
                              updateSelected({
                                hospitalName: e.target.value,
                                hospitalChoice: '(Enter hospital manually)',
                              })
                            }
                          />
                        </label>
                      </div>

                      <label className="ll-field" style={{ marginTop: 10 }}>
                        <span>Hospital Area / Manual Location Correction</span>
                        <input
                          className="ll-input"
                          placeholder="Ward, street, city, or landmark"
                          value={selectedPatient.hospitalLocation}
                          onChange={(e) => updateSelected({ hospitalLocation: e.target.value })}
                        />
                      </label>
                    </div>

                    {/* SECTION C: Contact Information */}
                    <div className="mp-section">
                      <div className="mp-section-head">
                        <h3 className="mp-section-title">
                          <Phone size={16} color="#a80f20" /> Section C — Contact Information
                        </h3>
                        <span className="mp-sec-badge">Privacy Protected</span>
                      </div>

                      <div className="ll-split-2">
                        <label className="ll-field">
                          <span>Primary Contact Number *</span>
                          <div className="mp-phone-row">
                            <select
                              className="ll-input"
                              value={selectedPatient.countryCode}
                              onChange={(e) => updateSelected({ countryCode: e.target.value })}
                            >
                              {COUNTRY_CODES.map((cc) => (
                                <option key={cc.code} value={cc.code}>{cc.label}</option>
                              ))}
                            </select>
                            <input
                              type="tel"
                              className="ll-input"
                              placeholder="10-digit phone number"
                              value={selectedPatient.contactPhone}
                              onChange={(e) => updateSelected({ contactPhone: e.target.value })}
                            />
                          </div>
                          <span className="mp-help">Shared only with authorized coordinators / responding banks.</span>
                        </label>

                        <label className="ll-field">
                          <span>Alternate Contact (Optional)</span>
                          <input
                            type="tel"
                            className="ll-input"
                            placeholder="Backup family or duty nurse number"
                            value={selectedPatient.alternatePhone}
                            onChange={(e) => updateSelected({ alternatePhone: e.target.value })}
                          />
                        </label>
                      </div>

                      <div className="ll-split-2" style={{ marginTop: 10 }}>
                        <label className="ll-field">
                          <span>Patient Name / Optional Identifier</span>
                          <input
                            className="ll-input"
                            placeholder="e.g. Ward 4 Bed 12 (avoid full sensitive ID)"
                            value={selectedPatient.patientName}
                            onChange={(e) => updateSelected({ patientName: e.target.value })}
                          />
                        </label>
                        <label className="ll-field">
                          <span>Coordination Notes (Optional)</span>
                          <input
                            className="ll-input"
                            placeholder="Component needed, timing, doctor contact"
                            value={selectedPatient.notes}
                            onChange={(e) => updateSelected({ notes: e.target.value })}
                          />
                        </label>
                      </div>
                    </div>

                    {/* SECTION D: Review & Per-Patient Result */}
                    <div className="mp-section">
                      <div className="mp-section-head">
                        <h3 className="mp-section-title">
                          <ClipboardCheck size={16} color="#059669" /> Section D — Review &amp; Match Status
                        </h3>
                        <span className="mp-sec-badge">
                          {currentMissing.length === 0 ? 'Ready' : `${currentMissing.length} missing`}
                        </span>
                      </div>

                      <div className="mp-review-grid">
                        <div className="mp-review-item">
                          <strong>Patient</strong>
                          {selectedPatient.label} ({selectedPatient.id}){selectedPatient.patientName ? ` — ${selectedPatient.patientName}` : ''}
                        </div>
                        <div className="mp-review-item">
                          <strong>Blood Requirement</strong>
                          {selectedPatient.bloodGroup} · {selectedPatient.unitsNeeded} unit(s) · {selectedPatient.emergencyLevel}
                        </div>
                        <div className="mp-review-item">
                          <strong>Hospital</strong>
                          {selectedPatient.hospitalName || 'Not entered'}
                        </div>
                        <div className="mp-review-item">
                          <strong>Contact</strong>
                          {selectedPatient.contactPhone ? `${selectedPatient.countryCode} ${selectedPatient.contactPhone}` : 'Not entered'}
                        </div>
                      </div>

                      {selectedPatient.matchResult && (
                        <div className="ll-alert-ok" style={{ marginTop: 10 }}>
                          <CheckCircle2 size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                          <strong>{selectedPatient.matchResult.status}</strong> — {selectedPatient.matchResult.compatibleDonorsFound} compatible donor(s) ·{' '}
                          {selectedPatient.matchResult.nearbyBanks.length} nearby bank(s). {selectedPatient.matchResult.note}
                        </div>
                      )}
                    </div>

                    {/* Separate Operations Footer */}
                    <div className="mp-action-bar">
                      <div className="mp-action-group">
                        <button type="button" className="mp-glossy-secondary" onClick={handleDuplicatePatient}>
                          <Copy size={14} /> Duplicate
                        </button>
                        <button
                          type="button"
                          className="mp-glossy-secondary mp-glossy-danger"
                          disabled={patients.length <= 1}
                          onClick={() => setConfirmDeleteId(selectedPatient.id)}
                        >
                          <Trash2 size={14} /> Remove Patient
                        </button>
                      </div>

                      <div className="mp-action-group">
                        <button type="button" className="mp-glossy-secondary" onClick={handleSaveAllPatients}>
                          <Save size={14} /> Save Patient Requests
                        </button>
                        <button type="button" className="mp-glossy-btn" onClick={handleRunMatchingAll}>
                          <Sparkles size={15} /> Run AI Donor Matching
                        </button>
                        <button type="button" className="mp-glossy-btn" onClick={handleContinue}>
                          Continue to Main Dashboard <ArrowRight size={16} className="mp-arrow" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="ll-card ll-req-shell">
                <form onSubmit={handleQuickDonorSubmit} className="ll-stack-sm">
                  <p className="ll-muted" style={{ fontSize: '0.82rem' }}>
                    <ShieldCheck size={14} style={{ verticalAlign: '-2px' }} /> Minimal donor details only — no full address, date of birth, or government ID required.
                  </p>
                  <div className="ll-bg-select-grid">
                    {BLOOD_GROUPS.map((bg) => (
                      <button
                        key={bg}
                        type="button"
                        className={`ll-bg-card ${donorBg === bg ? 'active' : ''}`}
                        onClick={() => setDonorBg(bg)}
                      >
                        <Droplets size={15} />
                        <span>{bg}</span>
                      </button>
                    ))}
                  </div>
                  <div className="ll-form-grid">
                    <label className="ll-field">
                      <span>Donor Name *</span>
                      <input className="ll-input" value={donorName} onChange={(e) => setDonorName(e.target.value)} placeholder="First name or initials" />
                    </label>
                    <label className="ll-field">
                      <span>Contact Number *</span>
                      <input className="ll-input" value={donorPhone} onChange={(e) => setDonorPhone(e.target.value)} placeholder="+91 / +1 / +44 ..." />
                    </label>
                    <label className="ll-field">
                      <span>Availability Status</span>
                      <select className="ll-input" value={donorAvail} onChange={(e) => setDonorAvail(e.target.value as 'Available' | 'Unavailable')}>
                        <option value="Available">Available</option>
                        <option value="Unavailable">Unavailable</option>
                      </select>
                    </label>
                  </div>
                  <label className="ll-field">
                    <span>Preferred Contact Method</span>
                    <select className="ll-input" value={contactMethod} onChange={(e) => setContactMethod(e.target.value)}>
                      <option value="Phone Call">Phone Call</option>
                      <option value="SMS">SMS</option>
                      <option value="WhatsApp">WhatsApp</option>
                      <option value="Email">Email</option>
                    </select>
                  </label>
                  <label className="ll-check-inline">
                    <input type="checkbox" checked={donorConsent} onChange={(e) => setDonorConsent(e.target.checked)} />
                    I consent to share my contact preference &amp; approximate location for matching emergency requests.
                  </label>
                  {donorMsg && <div className="ll-alert-ok">{donorMsg}</div>}
                  <div className="mp-action-bar">
                    <button type="submit" className="mp-glossy-btn">Register as Quick Donor</button>
                    <button type="button" className="mp-glossy-secondary" onClick={() => setActiveWorkspace('request')}>
                      Switch to Request Blood
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
