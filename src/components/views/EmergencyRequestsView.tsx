import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  ShieldCheck,
  Siren,
  XCircle,
} from 'lucide-react';
import type { EmergencyRequest, RequestStatus } from '../../types/bloodlink';
import { formatRelativeTime } from '../../services/geo';
import { respondToEmergencyApi } from '../../services/api';

interface EmergencyRequestsViewProps {
  requests: EmergencyRequest[];
  matchSummary?: {
    donorCount: number;
    bloodBanks: Array<{ id: string; name: string; distanceKm: number; phone: string | null }>;
  } | null;
  onDismissMatchSummary?: () => void;
  onOpenNewRequest: () => void;
  onUpdateStatus: (id: string, status: RequestStatus) => void;
  onResponseSaved: (message: string) => void;
}

export function EmergencyRequestsView({
  requests,
  matchSummary,
  onDismissMatchSummary,
  onOpenNewRequest,
  onUpdateStatus,
  onResponseSaved,
}: EmergencyRequestsViewProps) {
  const [statusFilter, setStatusFilter] = useState<'All' | RequestStatus>('All');
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [bankId, setBankId] = useState('');
  const [bankKey, setBankKey] = useState('');
  const [responderName, setResponderName] = useState('');
  const [unitsOffered, setUnitsOffered] = useState(1);
  const [respPhone, setRespPhone] = useState('');
  const [respMessage, setRespMessage] = useState('');
  const [respError, setRespError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (statusFilter === 'All') return requests;
    return requests.filter((r) => r.status === statusFilter);
  }, [requests, statusFilter]);

  const activeCount = requests.filter((r) => r.status === 'Active').length;
  const criticalCount = requests.filter((r) => r.status === 'Active' && r.urgency === 'Critical').length;

  const handleBankRespond = async (e: React.FormEvent, requestId: string) => {
    e.preventDefault();
    setRespError(null);
    try {
      await respondToEmergencyApi(
        requestId,
        {
          responderType: 'blood_bank',
          bloodBankId: bankId.trim(),
          responderName: responderName.trim(),
          status: 'offered',
          unitsOffered,
          contactPhone: respPhone.trim() || undefined,
          message: respMessage.trim(),
        },
        bankKey.trim(),
      );
      setRespondingId(null);
      setRespMessage('');
      onResponseSaved('Authorized blood bank response broadcast via Socket.IO.');
    } catch (err) {
      setRespError(err instanceof Error ? err.message : 'Response failed.');
    }
  };

  return (
    <div className="page-scroll">
      <div className="page-inner">
        <div className="page-hero">
          <div>
            <h1 className="page-title">Global Emergency Requests</h1>
            <p className="page-subtitle">
              Real-time Socket.IO emergency coordination connecting requesters, eligible donors,
              and authorized blood banks worldwide.
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={onOpenNewRequest}>
            <Plus size={16} />
            Request Blood Now
          </button>
        </div>

        {matchSummary && (
          <div className="card" style={{ borderColor: 'rgba(13, 148, 104, 0.4)', background: '#f7fdfa', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <strong style={{ color: 'var(--color-success)' }}>
                Dispatch complete: {matchSummary.donorCount} eligible donor(s) &amp; {matchSummary.bloodBanks.length} registered blood bank(s) notified
              </strong>
              {onDismissMatchSummary && (
                <button type="button" className="btn btn-outline btn-sm" onClick={onDismissMatchSummary}>
                  Dismiss
                </button>
              )}
            </div>
            {matchSummary.bloodBanks.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {matchSummary.bloodBanks.slice(0, 8).map((bank) => (
                  <span key={bank.id} className="badge-pill success">
                    {bank.name} ({bank.distanceKm.toFixed(1)} km){bank.phone ? ` · ${bank.phone}` : ''}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="stats-grid-4">
          <div className="kpi-tile">
            <span className="stat-icon red"><Siren size={18} /></span>
            <div>
              <div className="stat-value">{activeCount}</div>
              <div className="stat-label">Active Requests</div>
            </div>
          </div>
          <div className="kpi-tile">
            <span className="stat-icon navy"><AlertTriangle size={18} /></span>
            <div>
              <div className="stat-value">{criticalCount}</div>
              <div className="stat-label">Critical Priority</div>
            </div>
          </div>
          <div className="kpi-tile">
            <span className="stat-icon green"><CheckCircle2 size={18} /></span>
            <div>
              <div className="stat-value">{requests.filter((r) => r.status === 'Fulfilled').length}</div>
              <div className="stat-label">Fulfilled</div>
            </div>
          </div>
          <div className="kpi-tile">
            <span className="stat-icon blue"><MessageSquare size={18} /></span>
            <div>
              <div className="stat-value">
                {requests.reduce((acc, r) => acc + (r.responses?.length ?? 0), 0)}
              </div>
              <div className="stat-label">Live Responses</div>
            </div>
          </div>
        </div>

        <div className="filter-strip" style={{ paddingBottom: 0 }}>
          {(['All', 'Active', 'Fulfilled', 'Cancelled'] as const).map((status) => (
            <button
              key={status}
              type="button"
              className={`filter-chip ${statusFilter === status ? 'active' : ''}`}
              onClick={() => setStatusFilter(status)}
            >
              {status}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="card empty-state">
            <div className="empty-icon-circle"><Siren size={24} /></div>
            <strong>No emergency requests {statusFilter !== 'All' ? `(${statusFilter})` : 'yet'}</strong>
            <span style={{ fontSize: '0.84rem', maxWidth: 420 }}>
              Click &ldquo;Request Blood Now&rdquo; to dispatch a location-aware blood request to
              nearby registered blood banks and consenting compatible donors.
            </span>
            <button type="button" className="btn btn-primary" onClick={onOpenNewRequest}>
              <Plus size={15} /> Create Emergency Request
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {filtered.map((req) => (
              <article
                key={req.id}
                className={`request-card ${
                  req.status === 'Fulfilled' ? 'fulfilled' : req.status === 'Cancelled' ? 'cancelled' : ''
                }`}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                  <div>
                    <div className="fc-badge-row">
                      <span className="badge-pill blood">
                        {req.bloodGroup} · {req.unitsNeeded} unit{req.unitsNeeded > 1 ? 's' : ''}
                      </span>
                      <span className={`badge-pill ${req.urgency === 'Critical' ? 'blood' : req.urgency === 'Urgent' ? 'warning' : 'neutral'}`}>
                        {req.urgency}
                      </span>
                      <span className={`badge-pill ${req.status === 'Fulfilled' ? 'success' : req.status === 'Cancelled' ? 'neutral' : 'hospital'}`}>
                        {req.status}
                      </span>
                      <span className="badge-pill neutral">
                        {req.source === 'server' ? 'Live DB' : 'Local'}
                      </span>
                    </div>
                    <h3 className="fc-title">{req.patientName}</h3>
                  </div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--color-muted)' }}>
                    {formatRelativeTime(req.createdAt)}
                  </span>
                </div>

                <div className="fc-info-list" style={{ marginTop: 0 }}>
                  <div className="fc-info-row">
                    <MapPin size={14} />
                    <span>
                      <strong>{req.hospitalName}</strong>
                      {req.locationText && req.locationText !== req.hospitalName ? ` — ${req.locationText}` : ''}
                    </span>
                  </div>
                  <div className="fc-info-row">
                    <Phone size={14} />
                    <a href={`tel:${req.contactPhone.replace(/[^+\d]/g, '')}`}>{req.contactPhone}</a>
                  </div>
                  {req.notes && (
                    <div className="fc-info-row" style={{ color: 'var(--color-slate)' }}>
                      <span>Notes: {req.notes}</span>
                    </div>
                  )}
                </div>

                {req.responses && req.responses.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 10, borderRadius: 12, background: 'var(--color-surface)' }}>
                    <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--color-navy)' }}>
                      Responses ({req.responses.length})
                    </div>
                    {req.responses.map((resp) => (
                      <div key={resp.id} style={{ fontSize: '0.78rem', color: 'var(--color-slate)' }}>
                        <strong style={{ color: 'var(--color-navy)' }}>{resp.responderName}</strong> ({resp.responderType})
                        {resp.unitsOffered ? ` offered ${resp.unitsOffered}u` : ''} · {resp.message}
                      </div>
                    ))}
                  </div>
                )}

                {req.status === 'Active' && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {req.source === 'server' && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => setRespondingId(respondingId === req.id ? null : req.id)}
                      >
                        <ShieldCheck size={14} />
                        Blood Bank Response
                      </button>
                    )}
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => onUpdateStatus(req.id, 'Fulfilled')}>
                      <CheckCircle2 size={14} color="#0d9468" />
                      Mark Fulfilled
                    </button>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => onUpdateStatus(req.id, 'Cancelled')}>
                      <XCircle size={14} />
                      Cancel
                    </button>
                  </div>
                )}

                {respondingId === req.id && (
                  <form onSubmit={(e) => void handleBankRespond(e, req.id)} style={{ padding: 14, borderRadius: 12, background: 'var(--color-surface)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {respError && <div style={{ color: 'var(--color-primary)', fontSize: '0.8rem', fontWeight: 600 }}>{respError}</div>}
                    <div className="form-grid-2">
                      <input className="input-field" placeholder="Registered Blood Bank ID (UUID)" value={bankId} onChange={(e) => setBankId(e.target.value)} required />
                      <input className="input-field" type="password" placeholder="Secret API Key (bl_live_...)" value={bankKey} onChange={(e) => setBankKey(e.target.value)} required />
                    </div>
                    <div className="form-grid-2">
                      <input className="input-field" placeholder="Blood bank name" value={responderName} onChange={(e) => setResponderName(e.target.value)} required />
                      <input className="input-field" type="number" min={0} max={50} placeholder="Units offered" value={unitsOffered} onChange={(e) => setUnitsOffered(Number(e.target.value))} />
                    </div>
                    <div className="form-grid-2">
                      <input className="input-field" placeholder="Callback phone" value={respPhone} onChange={(e) => setRespPhone(e.target.value)} />
                      <input className="input-field" placeholder="Status message / instructions" value={respMessage} onChange={(e) => setRespMessage(e.target.value)} />
                    </div>
                    <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>
                      Send Authorized Response
                    </button>
                  </form>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
