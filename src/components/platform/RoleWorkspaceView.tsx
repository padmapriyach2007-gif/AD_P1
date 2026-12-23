import { useMemo, useState } from 'react';
import {
  Activity,
  Award,
  Building2,
  CheckCircle2,
  Clock,
  HeartHandshake,
  Plus,
  ShieldCheck,
  Trash2,
  UserRound,
} from 'lucide-react';
import { BLOOD_GROUPS, type BloodGroup } from '../../types/bloodlink';
import {
  COMPONENT_TYPES,
  type AuditLogEntry,
  type AuthUser,
  type BankDirectoryRecord,
  type BloodComponentType,
  type DonorResponseChoice,
  type HospitalRecord,
  type InventoryBatch,
  type LiveDonorResponse,
  type PlatformEmergencyRequest,
  type StockTransfer,
  type SupportedLanguage,
  type UserRole,
} from '../../types/platform';
import {
  calculateEligibility,
  computeExpiryMeta,
  computePriority,
} from '../../services/lifelinkLogic';
import { DEMO_MONTHLY_TRENDS } from '../../services/demoData';
import { t } from '../../services/i18n';
import { QrBadge } from './QrBadge';
import { StockBarChart, TrendLineChart } from './AnalyticsCharts';
import { VoiceRequestPanel } from './VoiceRequestPanel';
import { SyncMonitorPanel } from './SyncMonitorPanel';

interface RoleWorkspaceViewProps {
  currentUser: AuthUser;
  language: SupportedLanguage;
  batches: InventoryBatch[];
  requests: PlatformEmergencyRequest[];
  responses: LiveDonorResponse[];
  hospitals: HospitalRecord[];
  banks: BankDirectoryRecord[];
  transfers: StockTransfer[];
  auditLogs: AuditLogEntry[];
  donorLastDonation: string;
  donorBloodGroup: BloodGroup;
  donorAvailable: boolean;
  onSwitchRole: (role: UserRole) => void;
  onToggleDonorAvailable: (next: boolean) => void;
  onDonorBloodGroupChange: (bg: BloodGroup) => void;
  onLogDonation: (date: string) => void;
  onDonorRespond: (requestId: string, choice: DonorResponseChoice, etaMinutes?: number) => void;
  onCreateRequest: (payload: {
    patientLabel: string;
    bloodGroup: BloodGroup;
    componentType: BloodComponentType;
    unitsRequired: number;
    hospitalName: string;
    urgency: 'Critical' | 'Urgent' | 'Scheduled';
  }) => void;
  onFulfillRequest: (requestId: string) => void;
  onAddBatch: (batch: Omit<InventoryBatch, 'id' | 'lastUpdated' | 'status'>) => void;
  onAdjustBatchUnits: (batchId: string, delta: number) => void;
  onRemoveBatch: (batchId: string) => void;
  onToggleVerifyHospital: (hospitalId: string) => void;
  onToggleVerifyBank: (bankId: string) => void;
  onApproveTransfer: (transferId: string) => void;
}

const ROLE_TABS: Array<{ role: UserRole; labelKey: string; icon: typeof UserRound }> = [
  { role: 'donor', labelKey: 'donorRole', icon: HeartHandshake },
  { role: 'patient', labelKey: 'patientRole', icon: UserRound },
  { role: 'blood_bank', labelKey: 'bankRole', icon: Building2 },
  { role: 'admin', labelKey: 'adminRole', icon: ShieldCheck },
];

export function RoleWorkspaceView(props: RoleWorkspaceViewProps) {
  const activeRole = props.currentUser.role;

  // Blood Bank form state
  const [newBatchCode, setNewBatchCode] = useState(() => `LL-${Math.floor(100 + Math.random() * 900)}`);
  const [newBatchBg, setNewBatchBg] = useState<BloodGroup>('O+');
  const [newBatchComp, setNewBatchComp] = useState<BloodComponentType>('Whole Blood');
  const [newBatchUnits, setNewBatchUnits] = useState(4);
  const [newBatchCol, setNewBatchCol] = useState(() => new Date().toISOString().slice(0, 10));
  const [newBatchExp, setNewBatchExp] = useState(() =>
    new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
  );

  // Patient manual request state
  const [patientLabel, setPatientLabel] = useState('');
  const [reqBg, setReqBg] = useState<BloodGroup>('O-');
  const [reqComp, setReqComp] = useState<BloodComponentType>('Whole Blood');
  const [reqUnits, setReqUnits] = useState(2);
  const [reqHosp, setReqHosp] = useState('');
  const [reqUrgency, setReqUrgency] = useState<'Critical' | 'Urgent' | 'Scheduled'>('Critical');

  const eligibility = useMemo(
    () => calculateEligibility(props.donorLastDonation, 90),
    [props.donorLastDonation],
  );

  const usableUnitsTotal = useMemo(
    () =>
      props.batches
        .filter((b) => computeExpiryMeta(b.expiryDate).status !== 'expired')
        .reduce((sum, b) => sum + b.unitsAvailable, 0),
    [props.batches],
  );

  const stockByGroup = useMemo(
    () =>
      BLOOD_GROUPS.map((bg) => ({
        bloodGroup: bg,
        units: props.batches
          .filter((b) => b.bloodGroup === bg && computeExpiryMeta(b.expiryDate).status !== 'expired')
          .reduce((sum, b) => sum + b.unitsAvailable, 0),
      })),
    [props.batches],
  );

  const activeRequests = props.requests.filter((r) => r.status !== 'Fulfilled' && r.status !== 'Cancelled');
  const criticalShortages = stockByGroup.filter((g) => g.units <= 3).length;
  const comingCount = props.responses.filter((r) => r.responseType === 'coming').length;

  return (
    <div className="ll-page">
      <div className="ll-page-head">
        <div>
          <h2>Role Command Workspace — {props.currentUser.fullName}</h2>
          <p className="ll-muted">
            Switch views below to explore dedicated Donor, Patient, Blood Bank, and Administrator dashboards.
          </p>
        </div>
        <div className="ll-chip-row">
          {ROLE_TABS.map((rt) => {
            const Icon = rt.icon;
            return (
              <button
                key={rt.role}
                type="button"
                className={`ll-chip ${activeRole === rt.role ? 'active' : ''}`}
                onClick={() => props.onSwitchRole(rt.role)}
              >
                <Icon size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                {t(props.language, rt.labelKey)}
              </button>
            );
          })}
        </div>
      </div>

      {/* ================= DONOR DASHBOARD ================= */}
      {activeRole === 'donor' && (
        <>
          <div className="ll-split-2">
            <div className="ll-card">
              <div className="ll-card-head">
                <h3 className="ll-card-title">90-Day Donor Eligibility Tracker</h3>
                <span className={`ll-status-pill ${eligibility.eligible ? 'll-st-sufficient' : 'll-st-low'}`}>
                  {eligibility.eligible ? 'Potentially Eligible' : `${eligibility.daysRemaining}d remaining`}
                </span>
              </div>
              <div className="ll-progress-wrap">
                <div className="ll-progress-bar">
                  <div className="ll-progress-fill" style={{ width: `${eligibility.progressPercent}%`, background: eligibility.eligible ? '#059669' : '#d97706' }} />
                </div>
                <div className="ll-progress-meta">
                  <span>Last donation: <strong>{props.donorLastDonation || 'Not recorded'}</strong></span>
                  <span>Next potential: <strong>{eligibility.nextEligibleDate || 'Ready now'}</strong></span>
                </div>
              </div>
              <p className="ll-muted" style={{ fontSize: '0.75rem', marginTop: 8 }}>
                {t(props.language, 'eligibilityNote')}
              </p>

              <div className="ll-form-grid" style={{ marginTop: 12 }}>
                <label className="ll-field">
                  <span>My Blood Group</span>
                  <select className="ll-input" value={props.donorBloodGroup} onChange={(e) => props.onDonorBloodGroupChange(e.target.value as BloodGroup)}>
                    {BLOOD_GROUPS.map((bg) => (
                      <option key={bg} value={bg}>{bg}</option>
                    ))}
                  </select>
                </label>
                <label className="ll-field">
                  <span>Record Last Donation Date</span>
                  <input type="date" className="ll-input" value={props.donorLastDonation} onChange={(e) => props.onLogDonation(e.target.value)} />
                </label>
              </div>
              <label className="ll-check-inline" style={{ marginTop: 12 }}>
                <input type="checkbox" checked={props.donorAvailable} onChange={(e) => props.onToggleDonorAvailable(e.target.checked)} />
                Available to receive emergency alerts (opt-out anytime without penalty)
              </label>
            </div>

            <div className="ll-card ll-qr-profile">
              <QrBadge value={`LIFELINK360:DONOR:${props.currentUser.id}:${props.donorBloodGroup}`} size={126} label="Donor ID Badge" />
              <div>
                <h3 style={{ margin: '0 0 4px' }}>{props.currentUser.fullName}</h3>
                <span className="ll-blood-pill">{props.donorBloodGroup}</span>
                <p className="ll-muted" style={{ fontSize: '0.8rem', marginTop: 8 }}>
                  <Award size={14} style={{ verticalAlign: '-2px', color: '#c62828' }} /> Participation metric: <strong>High Reliability</strong> (zero penalty for declining emergency requests).
                </p>
                <p className="ll-muted" style={{ fontSize: '0.72rem' }}>
                  QR badge displays permitted identity only — not a substitute for clinical blood typing or medical screening.
                </p>
              </div>
            </div>
          </div>

          <div className="ll-card">
            <h3 className="ll-card-title" style={{ marginBottom: 10 }}>
              Nearby Emergency Alerts — Respond Instantly
            </h3>
            <div className="ll-stack-sm">
              {activeRequests.map((req) => (
                <div key={req.id} className="ll-alert-card">
                  <div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span className="ll-blood-pill">{req.bloodGroup}</span>
                      <span className={`ll-status-pill ${req.priorityLevel === 'Critical' ? 'll-st-critical' : 'll-st-low'}`}>
                        {req.priorityLevel} Priority ({req.priorityScore})
                      </span>
                      <strong>{req.hospitalName}</strong>
                    </div>
                    <div className="ll-muted" style={{ fontSize: '0.78rem', marginTop: 4 }}>
                      Needs {req.unitsRequired} unit(s) {req.componentType} · {req.city} · Radius {req.searchRadiusKm} km
                    </div>
                  </div>
                  <div className="ll-chip-row">
                    <button type="button" className="ll-btn ll-btn-ok" onClick={() => props.onDonorRespond(req.id, 'coming', 20)}>
                      {t(props.language, 'coming')}
                    </button>
                    <button type="button" className="ll-btn ll-btn-outline" onClick={() => props.onDonorRespond(req.id, 'contact_me', 30)}>
                      {t(props.language, 'contactMe')}
                    </button>
                    <button type="button" className="ll-btn ll-btn-outline" onClick={() => props.onDonorRespond(req.id, 'maybe_later')}>
                      {t(props.language, 'maybeLater')}
                    </button>
                    <button type="button" className="ll-btn ll-btn-muted" onClick={() => props.onDonorRespond(req.id, 'not_available')}>
                      {t(props.language, 'notAvailable')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* ================= PATIENT / REQUESTER DASHBOARD ================= */}
      {activeRole === 'patient' && (
        <>
          <VoiceRequestPanel
            language={props.language}
            onConfirmParsed={(draft) =>
              props.onCreateRequest({
                patientLabel: 'Voice Emergency Case',
                bloodGroup: draft.bloodGroup,
                componentType: 'Whole Blood',
                unitsRequired: draft.units,
                hospitalName: draft.hospitalName,
                urgency: draft.urgency,
              })
            }
          />

          <form
            className="ll-card"
            onSubmit={(e) => {
              e.preventDefault();
              if (!reqHosp.trim()) return;
              const stockMatch = stockByGroup.find((g) => g.bloodGroup === reqBg)?.units ?? 0;
              computePriority({
                hospitalVerified: false,
                urgency: reqUrgency,
                bloodGroup: reqBg,
                unitsRequired: reqUnits,
                availableStockUnits: stockMatch,
                acceptedDonors: 0,
              });
              props.onCreateRequest({
                patientLabel: patientLabel.trim() || 'Emergency Case',
                bloodGroup: reqBg,
                componentType: reqComp,
                unitsRequired: reqUnits,
                hospitalName: reqHosp.trim(),
                urgency: reqUrgency,
              });
              setPatientLabel('');
              setReqHosp('');
            }}
          >
            <h3 className="ll-card-title" style={{ marginBottom: 10 }}>Create Emergency Blood Request</h3>
            <div className="ll-form-grid">
              <label className="ll-field">
                <span>Patient Label / Case ID (privacy-safe)</span>
                <input className="ll-input" value={patientLabel} onChange={(e) => setPatientLabel(e.target.value)} placeholder="Ward B / Case #104" />
              </label>
              <label className="ll-field">
                <span>Hospital Name *</span>
                <input className="ll-input" required value={reqHosp} onChange={(e) => setReqHosp(e.target.value)} placeholder="Hospital name" />
              </label>
              <label className="ll-field">
                <span>Blood Group</span>
                <select className="ll-input" value={reqBg} onChange={(e) => setReqBg(e.target.value as BloodGroup)}>
                  {BLOOD_GROUPS.map((bg) => (
                    <option key={bg} value={bg}>{bg}</option>
                  ))}
                </select>
              </label>
              <label className="ll-field">
                <span>Component</span>
                <select className="ll-input" value={reqComp} onChange={(e) => setReqComp(e.target.value as BloodComponentType)}>
                  {COMPONENT_TYPES.map((ct) => (
                    <option key={ct} value={ct}>{ct}</option>
                  ))}
                </select>
              </label>
              <label className="ll-field">
                <span>Units Needed</span>
                <input type="number" min={1} max={30} className="ll-input" value={reqUnits} onChange={(e) => setReqUnits(Math.max(1, Number(e.target.value) || 1))} />
              </label>
              <label className="ll-field">
                <span>Urgency</span>
                <select className="ll-input" value={reqUrgency} onChange={(e) => setReqUrgency(e.target.value as 'Critical' | 'Urgent' | 'Scheduled')}>
                  <option value="Critical">Critical</option>
                  <option value="Urgent">Urgent</option>
                  <option value="Scheduled">Scheduled</option>
                </select>
              </label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
              <button type="submit" className="ll-btn ll-btn-primary">Dispatch Emergency Request</button>
            </div>
          </form>

          {props.requests.map((req) => {
            const reqResponses = props.responses.filter((r) => r.requestId === req.id);
            const coming = reqResponses.filter((r) => r.responseType === 'coming').length;
            const contact = reqResponses.filter((r) => r.responseType === 'contact_me').length;
            const declined = reqResponses.filter((r) => r.responseType === 'not_available').length;
            return (
              <div key={req.id} className="ll-card">
                <div className="ll-card-head">
                  <div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span className="ll-blood-pill">{req.bloodGroup}</span>
                      <strong>{req.patientLabel} — {req.hospitalName}</strong>
                      <span className={`ll-status-pill ${req.status === 'Fulfilled' ? 'll-st-sufficient' : 'll-st-critical'}`}>
                        {req.status}
                      </span>
                    </div>
                    <div className="ll-muted" style={{ fontSize: '0.78rem', marginTop: 4 }}>
                      {req.unitsRequired} unit(s) {req.componentType} · Sent to {req.notificationsSent} donors · Priority {req.priorityLevel} ({req.priorityScore})
                    </div>
                  </div>
                  {req.status !== 'Fulfilled' && (
                    <button type="button" className="ll-btn ll-btn-ok" onClick={() => props.onFulfillRequest(req.id)}>
                      <CheckCircle2 size={14} /> Mark Fulfilled &amp; Close
                    </button>
                  )}
                </div>

                {/* Live Response Tracker Counters */}
                <div className="ll-kpi-mini-row">
                  <div className="ll-kpi-mini"><span>Notifications Sent</span><strong>{req.notificationsSent}</strong></div>
                  <div className="ll-kpi-mini ok"><span>I Am Coming</span><strong>{coming}</strong></div>
                  <div className="ll-kpi-mini warn"><span>Contact Me</span><strong>{contact}</strong></div>
                  <div className="ll-kpi-mini"><span>Unavailable</span><strong>{declined}</strong></div>
                </div>

                {reqResponses.length > 0 && (
                  <div className="ll-stack-sm" style={{ marginTop: 10 }}>
                    {reqResponses.map((resp) => (
                      <div key={resp.id} className="ll-donor-row">
                        <div>
                          <strong>{resp.donorName}</strong> ({resp.bloodGroup}) —{' '}
                          <span className="ll-badge ll-badge-navy">{resp.responseType.replace('_', ' ')}</span>
                          <div className="ll-muted" style={{ fontSize: '0.75rem' }}>{resp.message || 'Response recorded'}</div>
                        </div>
                        <span className="ll-muted" style={{ fontSize: '0.75rem' }}>
                          {resp.estimatedArrivalMinutes ? `ETA ~${resp.estimatedArrivalMinutes} min` : 'No ETA'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Request Timeline */}
                <div className="ll-timeline">
                  <h4><Clock size={14} /> Emergency Request Timeline</h4>
                  {req.timeline.map((ev) => (
                    <div key={ev.id} className="ll-tl-item">
                      <span className="ll-tl-dot" />
                      <div>
                        <strong>{ev.title}</strong>
                        <div className="ll-muted" style={{ fontSize: '0.75rem' }}>
                          {ev.description} · {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </>
      )}

      {/* ================= BLOOD BANK DASHBOARD ================= */}
      {activeRole === 'blood_bank' && (
        <>
          <form
            className="ll-card"
            onSubmit={(e) => {
              e.preventDefault();
              props.onAddBatch({
                batchCode: newBatchCode.trim() || `LL-${Date.now().toString().slice(-4)}`,
                bloodBankId: props.banks[0]?.id || 'demo-bank-1',
                bloodBankName: props.banks[0]?.name || 'Metro Central Blood Bank (DEMO)',
                city: props.banks[0]?.city || 'Hyderabad',
                bloodGroup: newBatchBg,
                componentType: newBatchComp,
                unitsAvailable: newBatchUnits,
                collectionDate: newBatchCol,
                expiryDate: newBatchExp,
                isDemo: true,
              });
              setNewBatchCode(`LL-${Math.floor(100 + Math.random() * 900)}`);
            }}
          >
            <h3 className="ll-card-title" style={{ marginBottom: 10 }}>
              <Plus size={16} color="#c62828" /> Add Verified Blood Batch
            </h3>
            <div className="ll-form-grid">
              <label className="ll-field">
                <span>Batch Code</span>
                <input className="ll-input" required value={newBatchCode} onChange={(e) => setNewBatchCode(e.target.value)} />
              </label>
              <label className="ll-field">
                <span>Blood Group</span>
                <select className="ll-input" value={newBatchBg} onChange={(e) => setNewBatchBg(e.target.value as BloodGroup)}>
                  {BLOOD_GROUPS.map((bg) => (
                    <option key={bg} value={bg}>{bg}</option>
                  ))}
                </select>
              </label>
              <label className="ll-field">
                <span>Component</span>
                <select className="ll-input" value={newBatchComp} onChange={(e) => setNewBatchComp(e.target.value as BloodComponentType)}>
                  {COMPONENT_TYPES.map((ct) => (
                    <option key={ct} value={ct}>{ct}</option>
                  ))}
                </select>
              </label>
              <label className="ll-field">
                <span>Units</span>
                <input type="number" min={1} max={100} className="ll-input" value={newBatchUnits} onChange={(e) => setNewBatchUnits(Math.max(1, Number(e.target.value) || 1))} />
              </label>
              <label className="ll-field">
                <span>Collection Date</span>
                <input type="date" className="ll-input" value={newBatchCol} onChange={(e) => setNewBatchCol(e.target.value)} />
              </label>
              <label className="ll-field">
                <span>Expiry Date</span>
                <input type="date" className="ll-input" value={newBatchExp} onChange={(e) => setNewBatchExp(e.target.value)} />
              </label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
              <button type="submit" className="ll-btn ll-btn-primary">Save Batch to Inventory</button>
            </div>
          </form>

          <div className="ll-card">
            <h3 className="ll-card-title" style={{ marginBottom: 10 }}>Manage Inventory Batches (Non-Negative FEFO Stock)</h3>
            <div className="ll-table-wrap">
              <table className="ll-table">
                <thead>
                  <tr>
                    <th>Batch</th>
                    <th>Group</th>
                    <th>Component</th>
                    <th>Units</th>
                    <th>Expiry</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {props.batches.map((b) => {
                    const exp = computeExpiryMeta(b.expiryDate);
                    return (
                      <tr key={b.id}>
                        <td><code>{b.batchCode}</code></td>
                        <td><span className="ll-blood-pill">{b.bloodGroup}</span></td>
                        <td>{b.componentType}</td>
                        <td><strong>{b.unitsAvailable}</strong></td>
                        <td><span className={`ll-exp-pill ll-exp-${exp.status}`}>{b.expiryDate} ({exp.label})</span></td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button type="button" className="ll-btn ll-btn-outline" onClick={() => props.onAdjustBatchUnits(b.id, 1)}>+1</button>
                            <button type="button" className="ll-btn ll-btn-outline" disabled={b.unitsAvailable <= 0} onClick={() => props.onAdjustBatchUnits(b.id, -1)}>-1</button>
                            <button type="button" className="ll-icon-btn" onClick={() => props.onRemoveBatch(b.id)} aria-label="Remove batch">
                              <Trash2 size={14} color="#c62828" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="ll-card">
            <h3 className="ll-card-title" style={{ marginBottom: 10 }}>Inter-Bank Stock Transfers</h3>
            {props.transfers.map((tr) => (
              <div key={tr.id} className="ll-donor-row">
                <div>
                  <strong>{tr.units}u {tr.bloodGroup} {tr.componentType}</strong>
                  <div className="ll-muted" style={{ fontSize: '0.78rem' }}>{tr.fromBankName} → {tr.toBankName} · {tr.notes}</div>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span className={`ll-status-pill ${tr.status === 'completed' ? 'll-st-sufficient' : 'll-st-low'}`}>{tr.status}</span>
                  {tr.status !== 'completed' && (
                    <button type="button" className="ll-btn ll-btn-ok" onClick={() => props.onApproveTransfer(tr.id)}>
                      Confirm Transfer
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* ================= ADMINISTRATOR COMMAND CENTER ================= */}
      {activeRole === 'admin' && (
        <>
          <div className="ll-kpi-row">
            <div className="ll-kpi-card"><span>Total Usable Units</span><strong>{usableUnitsTotal}</strong></div>
            <div className="ll-kpi-card"><span>Verified Banks</span><strong>{props.banks.filter((b) => b.verified).length}/{props.banks.length}</strong></div>
            <div className="ll-kpi-card"><span>Verified Hospitals</span><strong>{props.hospitals.filter((h) => h.verified).length}/{props.hospitals.length}</strong></div>
            <div className="ll-kpi-card critical"><span>Critical Shortages</span><strong>{criticalShortages}</strong></div>
            <div className="ll-kpi-card"><span>Active Requests</span><strong>{activeRequests.length}</strong></div>
            <div className="ll-kpi-card ok"><span>Donors Coming</span><strong>{comingCount}</strong></div>
          </div>

          <div className="ll-split-2">
            <div className="ll-card">
              <h3 className="ll-card-title">Network Blood Group Availability</h3>
              <StockBarChart data={stockByGroup} />
            </div>
            <div className="ll-card">
              <h3 className="ll-card-title">Monthly Donation vs Request Trends</h3>
              <TrendLineChart data={DEMO_MONTHLY_TRENDS} />
            </div>
          </div>

          <div className="ll-split-2">
            <div className="ll-card">
              <h3 className="ll-card-title" style={{ marginBottom: 10 }}>Verify Hospitals</h3>
              <div className="ll-stack-sm">
                {props.hospitals.map((h) => (
                  <div key={h.id} className="ll-donor-row">
                    <div>
                      <strong>{h.name}</strong>
                      <div className="ll-muted" style={{ fontSize: '0.76rem' }}>{h.city} · {h.activeRequests} active request(s)</div>
                    </div>
                    <button
                      type="button"
                      className={`ll-btn ${h.verified ? 'll-btn-ok' : 'll-btn-outline'}`}
                      onClick={() => props.onToggleVerifyHospital(h.id)}
                    >
                      {h.verified ? 'Verified' : 'Verify Hospital'}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="ll-card">
              <h3 className="ll-card-title" style={{ marginBottom: 10 }}>Verify Blood Banks</h3>
              <div className="ll-stack-sm">
                {props.banks.map((b) => (
                  <div key={b.id} className="ll-donor-row">
                    <div>
                      <strong>{b.name}</strong>
                      <div className="ll-muted" style={{ fontSize: '0.76rem' }}>{b.city} · {b.phone}</div>
                    </div>
                    <button
                      type="button"
                      className={`ll-btn ${b.verified ? 'll-btn-ok' : 'll-btn-outline'}`}
                      onClick={() => props.onToggleVerifyBank(b.id)}
                    >
                      {b.verified ? 'Verified' : 'Verify Bank'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <SyncMonitorPanel currentUser={props.currentUser} />

          <div className="ll-card">
            <h3 className="ll-card-title" style={{ marginBottom: 10 }}>
              <Activity size={16} color="#c62828" /> Audit Logs &amp; Security Activity
            </h3>
            <div className="ll-table-wrap">
              <table className="ll-table">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Actor</th>
                    <th>Entity</th>
                    <th>Details</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {props.auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td><code>{log.action}</code></td>
                      <td>{log.actorName} <span className="ll-muted">({log.actorRole})</span></td>
                      <td>{log.entityType}</td>
                      <td>{log.details}</td>
                      <td className="ll-muted">{new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
