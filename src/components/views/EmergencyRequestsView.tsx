import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Phone,
  Plus,
  Siren,
  XCircle,
} from 'lucide-react';
import type { EmergencyRequest, RequestStatus } from '../../types/bloodlink';
import { formatRelativeTime } from '../../services/geo';

interface EmergencyRequestsViewProps {
  requests: EmergencyRequest[];
  onOpenNewRequest: () => void;
  onUpdateStatus: (id: string, status: RequestStatus) => void;
}

export function EmergencyRequestsView({
  requests,
  onOpenNewRequest,
  onUpdateStatus,
}: EmergencyRequestsViewProps) {
  const [statusFilter, setStatusFilter] = useState<'All' | RequestStatus>('All');

  const filtered = useMemo(() => {
    if (statusFilter === 'All') return requests;
    return requests.filter((r) => r.status === statusFilter);
  }, [requests, statusFilter]);

  const activeCount = requests.filter((r) => r.status === 'Active').length;
  const criticalCount = requests.filter((r) => r.status === 'Active' && r.urgency === 'Critical').length;

  return (
    <div className="page-scroll">
      <div className="page-inner">
        <div className="page-hero">
          <div>
            <h1 className="page-title">Emergency Blood Requests</h1>
            <p className="page-subtitle">
              Track and manage urgent blood requests created in this session. Every request is
              persisted locally in your browser.
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={onOpenNewRequest}>
            <Plus size={16} />
            Request Blood Now
          </button>
        </div>

        <div className="stats-grid-4">
          <div className="kpi-tile">
            <span className="stat-icon red">
              <Siren size={18} />
            </span>
            <div>
              <div className="stat-value">{activeCount}</div>
              <div className="stat-label">Active Requests</div>
            </div>
          </div>
          <div className="kpi-tile">
            <span className="stat-icon navy">
              <AlertTriangle size={18} />
            </span>
            <div>
              <div className="stat-value">{criticalCount}</div>
              <div className="stat-label">Critical Priority</div>
            </div>
          </div>
          <div className="kpi-tile">
            <span className="stat-icon green">
              <CheckCircle2 size={18} />
            </span>
            <div>
              <div className="stat-value">
                {requests.filter((r) => r.status === 'Fulfilled').length}
              </div>
              <div className="stat-label">Fulfilled</div>
            </div>
          </div>
          <div className="kpi-tile">
            <span className="stat-icon blue">
              <Plus size={18} />
            </span>
            <div>
              <div className="stat-value">{requests.length}</div>
              <div className="stat-label">Total Logged</div>
            </div>
          </div>
        </div>

        <div className="disclaimer-banner">
          <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            No external hospital dispatch server is attached in this build. Use this board to
            organize patient needs and call verified nearby blood banks directly from the Map
            Dashboard.
          </span>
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
            <div className="empty-icon-circle">
              <Siren size={24} />
            </div>
            <strong>No emergency requests {statusFilter !== 'All' ? `(${statusFilter})` : 'yet'}</strong>
            <span style={{ fontSize: '0.84rem', maxWidth: 420 }}>
              Click &ldquo;Request Blood Now&rdquo; to log an urgent requirement with blood group,
              units needed, hospital, and contact number.
            </span>
            <button type="button" className="btn btn-primary" onClick={onOpenNewRequest}>
              <Plus size={15} />
              Create First Request
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {filtered.map((req) => (
              <article
                key={req.id}
                className={`request-card ${
                  req.status === 'Fulfilled'
                    ? 'fulfilled'
                    : req.status === 'Cancelled'
                      ? 'cancelled'
                      : ''
                }`}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                  <div>
                    <div className="fc-badge-row">
                      <span className="badge-pill blood">
                        {req.bloodGroup} · {req.unitsNeeded} unit{req.unitsNeeded > 1 ? 's' : ''}
                      </span>
                      <span
                        className={`badge-pill ${
                          req.urgency === 'Critical'
                            ? 'blood'
                            : req.urgency === 'Urgent'
                              ? 'warning'
                              : 'neutral'
                        }`}
                      >
                        {req.urgency}
                      </span>
                      <span
                        className={`badge-pill ${
                          req.status === 'Fulfilled'
                            ? 'success'
                            : req.status === 'Cancelled'
                              ? 'neutral'
                              : 'hospital'
                        }`}
                      >
                        {req.status}
                      </span>
                    </div>
                    <h3 className="fc-title">{req.patientName}</h3>
                  </div>

                  <span style={{ fontSize: '0.75rem', color: 'var(--color-muted)', fontWeight: 500 }}>
                    {formatRelativeTime(req.createdAt)}
                  </span>
                </div>

                <div className="fc-info-list" style={{ marginTop: 0 }}>
                  <div className="fc-info-row">
                    <MapPin size={14} />
                    <span>
                      <strong>{req.hospitalName}</strong>
                      {req.locationText && req.locationText !== req.hospitalName
                        ? ` — ${req.locationText}`
                        : ''}
                    </span>
                  </div>
                  <div className="fc-info-row">
                    <Phone size={14} />
                    <a href={`tel:${req.contactPhone.replace(/[^+\d]/g, '')}`}>
                      {req.contactPhone}
                    </a>
                  </div>
                  {req.notes && (
                    <div className="fc-info-row" style={{ color: 'var(--color-slate)' }}>
                      <span>Notes: {req.notes}</span>
                    </div>
                  )}
                </div>

                {req.status === 'Active' && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onUpdateStatus(req.id, 'Fulfilled')}
                    >
                      <CheckCircle2 size={14} color="#0d9468" />
                      Mark Fulfilled
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => onUpdateStatus(req.id, 'Cancelled')}
                    >
                      <XCircle size={14} />
                      Cancel
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
