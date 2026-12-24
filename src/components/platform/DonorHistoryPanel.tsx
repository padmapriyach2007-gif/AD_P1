import { useEffect, useState } from 'react';
import { CalendarClock, Download, History, Search, ShieldCheck, Users } from 'lucide-react';
import { ALL_BLOOD_GROUPS } from '../../services/compatibility';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');

interface DonorHistoryData {
  donor: {
    id: string;
    donorCode: string | null;
    fullName: string;
    phone: string;
    email: string | null;
    bloodGroup: string;
    city: string | null;
    accountStatus: string | null;
    lastDonationDate: string | null;
    eligibilityStatus: string | null;
    totalSuccessfulDonations: number | null;
    createdAt: string;
  };
  registrationHistory: Array<{ id: string; eventType: string; changedFields: string[]; createdAt: string }>;
  donationHistory: Array<{
    id: string;
    bloodGroup: string | null;
    facilityName: string | null;
    donationDate: string;
    donationStatus: string;
    nextEligibleDate: string | null;
    screeningStatus: string;
  }>;
  emergencyRequestHistory: Array<{
    id: string;
    requestId: string;
    requiredBloodGroup: string;
    requestLocation: string;
    requestDate: string;
    donorResponse: string;
    responseTimestamp: string;
    fulfilmentStatus: string;
  }>;
  eligibilityHistory: Array<{
    id: string;
    previousStatus: string | null;
    currentStatus: string;
    lastDonationDate: string | null;
    daysSinceLastDonation: number | null;
    remainingWaitingDays: number;
    recalculatedAt: string;
  }>;
}

interface AdminDashboardData {
  summary: {
    totalRegisteredDonors: number;
    totalSuccessfulDonations: number;
    currentlyEligibleDonors: number;
    temporarilyIneligibleDonors: number;
    activeEmergencyResponses: number;
  };
  donors: Array<{
    id: string;
    donorCode: string | null;
    fullName: string;
    phone: string;
    bloodGroup: string;
    city: string | null;
    accountStatus: string | null;
    lastDonationDate: string | null;
    eligibilityStatus: string | null;
    totalSuccessfulDonations: number | null;
    createdAt: string;
  }>;
  recentDonations: Array<{
    id: string;
    donorCode: string | null;
    donorName: string;
    bloodGroup: string;
    facilityName: string | null;
    donationDate: string;
    donationStatus: string;
  }>;
}

export function DonorHistoryPanel({
  backendConnected,
  donorId,
  donorPhone,
}: {
  backendConnected: boolean;
  donorId?: string | null;
  donorPhone?: string | null;
}) {
  const [subView, setSubView] = useState<'personal' | 'admin'>('personal');
  const [historyData, setHistoryData] = useState<DonorHistoryData | null>(null);
  const [adminData, setAdminData] = useState<AdminDashboardData | null>(null);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [searchQ, setSearchQ] = useState('');
  const [bgFilter, setBgFilter] = useState('All');

  useEffect(() => {
    if (!backendConnected || !donorId) return;
    let cancelled = false;
    const qs = donorPhone ? `?phone=${encodeURIComponent(donorPhone)}` : '';
    void fetch(`${API_BASE}/api/donors/${encodeURIComponent(donorId)}/history${qs}`, {
      signal: AbortSignal.timeout(6000),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: DonorHistoryData | null) => {
        if (!cancelled && d) setHistoryData(d);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [backendConnected, donorId, donorPhone]);

  const loadAdminDashboard = async () => {
    if (!backendConnected) {
      setAdminError('Connect to BloodBee backend with an administrator token to view all donor records.');
      return;
    }
    setAdminError(null);
    const token = localStorage.getItem('bloodlink_auth_token') || '';
    if (!token) {
      setAdminError('Administrator sign-in required to access full donor database records.');
      return;
    }
    try {
      const params = new URLSearchParams();
      if (searchQ.trim()) params.set('q', searchQ.trim());
      if (bgFilter !== 'All') params.set('bloodGroup', bgFilter);
      const res = await fetch(`${API_BASE}/api/donors/admin/dashboard?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        setAdminError('Administrator role required to view full donor records.');
        return;
      }
      const data = (await res.json()) as AdminDashboardData;
      setAdminData(data);
    } catch {
      setAdminError('Unable to reach donor history dashboard.');
    }
  };

  const downloadBackup = async () => {
    const token = localStorage.getItem('bloodlink_auth_token') || '';
    if (!token) return;
    const res = await fetch(`${API_BASE}/api/donors/admin/backup`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const blob = new Blob([await res.text()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bloodbee-donor-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="ll-stack-sm">
      <div className="bam-mode-tabs" role="tablist">
        <button
          type="button"
          className={`bam-mode-tab ${subView === 'personal' ? 'active' : ''}`}
          onClick={() => setSubView('personal')}
        >
          <History size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} /> My Donor History
        </button>
        <button
          type="button"
          className={`bam-mode-tab ${subView === 'admin' ? 'active' : ''}`}
          onClick={() => {
            setSubView('admin');
            void loadAdminDashboard();
          }}
        >
          <Users size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} /> Donor History Dashboard (Admin)
        </button>
      </div>

      {subView === 'personal' ? (
        !historyData ? (
          <div className="ll-card ll-empty-sm">
            Register or sign in with your donor profile to view your persistent Registration, Donation, Emergency Request, and Eligibility history.
          </div>
        ) : (
          <div className="ll-stack-sm">
            <div className="ll-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <strong style={{ color: '#520812', fontSize: '1rem' }}>{historyData.donor.fullName}</strong>
                  <div className="ll-muted" style={{ fontSize: '0.78rem' }}>
                    ID: <strong>{historyData.donor.donorCode || historyData.donor.id}</strong> · Group:{' '}
                    <strong>{historyData.donor.bloodGroup}</strong> · Total Successful Donations:{' '}
                    <strong>{historyData.donor.totalSuccessfulDonations ?? 0}</strong>
                  </div>
                </div>
                <span className="bam-status-pill bam-status-available">
                  {historyData.donor.eligibilityStatus || 'Medical Screening Required'}
                </span>
              </div>
            </div>

            <div className="ll-split-2">
              <div className="ll-card ll-stack-sm">
                <strong style={{ color: '#520812', fontSize: '0.88rem' }}>
                  <CalendarClock size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  Donation History ({historyData.donationHistory.length})
                </strong>
                {historyData.donationHistory.length === 0 ? (
                  <div className="ll-empty-sm">No donation transactions recorded yet.</div>
                ) : (
                  historyData.donationHistory.map((d) => (
                    <div key={d.id} style={{ borderBottom: '1px solid #f1f5f9', paddingBottom: 6, fontSize: '0.78rem' }}>
                      <strong>{d.donationDate}</strong> · {d.bloodGroup || historyData.donor.bloodGroup} · {d.facilityName || 'Blood Bank'} —{' '}
                      <strong>{d.donationStatus}</strong>
                    </div>
                  ))
                )}
              </div>

              <div className="ll-card ll-stack-sm">
                <strong style={{ color: '#520812', fontSize: '0.88rem' }}>
                  <ShieldCheck size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  Eligibility History ({historyData.eligibilityHistory.length})
                </strong>
                {historyData.eligibilityHistory.length === 0 ? (
                  <div className="ll-empty-sm">No eligibility recalculations logged yet.</div>
                ) : (
                  historyData.eligibilityHistory.map((e) => (
                    <div key={e.id} style={{ borderBottom: '1px solid #f1f5f9', paddingBottom: 6, fontSize: '0.78rem' }}>
                      <strong>{e.currentStatus}</strong> (Remaining: {e.remainingWaitingDays}d) ·{' '}
                      {new Date(e.recalculatedAt).toLocaleString()}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="ll-split-2">
              <div className="ll-card ll-stack-sm">
                <strong style={{ color: '#520812', fontSize: '0.88rem' }}>
                  Emergency Request History ({historyData.emergencyRequestHistory.length})
                </strong>
                {historyData.emergencyRequestHistory.length === 0 ? (
                  <div className="ll-empty-sm">No emergency request responses yet.</div>
                ) : (
                  historyData.emergencyRequestHistory.map((r) => (
                    <div key={r.id} style={{ borderBottom: '1px solid #f1f5f9', paddingBottom: 6, fontSize: '0.78rem' }}>
                      <strong>{r.requiredBloodGroup}</strong> · {r.requestLocation} — <strong>{r.donorResponse}</strong> ({r.fulfilmentStatus})
                    </div>
                  ))
                )}
              </div>

              <div className="ll-card ll-stack-sm">
                <strong style={{ color: '#520812', fontSize: '0.88rem' }}>
                  Registration &amp; Profile History ({historyData.registrationHistory.length})
                </strong>
                {historyData.registrationHistory.length === 0 ? (
                  <div className="ll-empty-sm">No profile updates recorded.</div>
                ) : (
                  historyData.registrationHistory.map((p) => (
                    <div key={p.id} style={{ borderBottom: '1px solid #f1f5f9', paddingBottom: 6, fontSize: '0.78rem' }}>
                      <strong>{p.eventType}</strong> ({p.changedFields.join(', ')}) · {new Date(p.createdAt).toLocaleString()}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )
      ) : (
        <div className="ll-stack-sm">
          {adminError && <div className="ll-alert-warn">{adminError}</div>}
          <div className="ll-card" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              className="ll-input"
              style={{ flex: 1, minWidth: 200 }}
              placeholder="Search by Donor ID, Name, or Mobile Number..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
            />
            <select className="ll-input" value={bgFilter} onChange={(e) => setBgFilter(e.target.value)}>
              <option value="All">All Blood Groups</option>
              {ALL_BLOOD_GROUPS.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </select>
            <button type="button" className="mp-glossy-btn" style={{ padding: '8px 16px' }} onClick={() => void loadAdminDashboard()}>
              <Search size={13} /> Search
            </button>
            <button type="button" className="ll-btn ll-btn-outline" onClick={() => void downloadBackup()}>
              <Download size={13} /> Backup JSON
            </button>
          </div>

          {adminData && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                {[
                  ['Total Registered Donors', adminData.summary.totalRegisteredDonors],
                  ['Successful Donations', adminData.summary.totalSuccessfulDonations],
                  ['Eligible Donors', adminData.summary.currentlyEligibleDonors],
                  ['Temporarily Ineligible', adminData.summary.temporarilyIneligibleDonors],
                  ['Active Responses', adminData.summary.activeEmergencyResponses],
                  ['Recent Donations', adminData.recentDonations.length],
                ].map(([lbl, val]) => (
                  <div key={String(lbl)} className="ll-card" style={{ padding: '12px 14px', borderLeft: '4px solid #C8102E' }}>
                    <div className="ll-muted" style={{ fontSize: '0.73rem' }}>{lbl}</div>
                    <strong style={{ fontSize: '1.35rem', color: '#520812' }}>{val}</strong>
                  </div>
                ))}
              </div>

              <div className="ll-card ll-stack-sm">
                <strong style={{ color: '#520812' }}>Registered Donors ({adminData.donors.length})</strong>
                {adminData.donors.map((d) => (
                  <details key={d.id} style={{ border: '1px solid #f1d4d8', borderRadius: 10, padding: '8px 12px' }}>
                    <summary style={{ cursor: 'pointer', fontSize: '0.82rem', fontWeight: 700 }}>
                      {d.donorCode || d.id} · {d.fullName} ({d.bloodGroup}) — {d.eligibilityStatus || 'Pending'}
                    </summary>
                    <div className="ll-muted" style={{ fontSize: '0.76rem', marginTop: 6 }}>
                      Phone: {d.phone} · City: {d.city || '–'} · Last Donation: {d.lastDonationDate || 'Never'} · Successful Donations: {d.totalSuccessfulDonations ?? 0}
                    </div>
                  </details>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
