import { useMemo, useState } from 'react';
import { BellRing, Radar, ShieldCheck } from 'lucide-react';
import { BLOOD_GROUPS, type BloodGroup } from '../../types/bloodlink';
import type { LiveDonorRecord } from '../../types/platform';
import { getCompatibleDonorGroups } from '../../services/compatibility';
import { calculateEligibility } from '../../services/lifelinkLogic';

interface DonorRadarViewProps {
  donors: LiveDonorRecord[];
  isDemo: boolean;
  onDispatchAlert: (payload: { bloodGroup: BloodGroup; radiusKm: number; count: number }) => void;
}

const RADII = [2, 5, 10, 20, 50];

export function DonorRadarView({ donors, isDemo, onDispatchAlert }: DonorRadarViewProps) {
  const [targetGroup, setTargetGroup] = useState<BloodGroup>('O-');
  const [radiusKm, setRadiusKm] = useState<number>(10);
  const [onlyEligible, setOnlyEligible] = useState(true);
  const [dispatchedCount, setDispatchedCount] = useState<number | null>(null);

  const compatibleGroups = useMemo(() => getCompatibleDonorGroups(targetGroup), [targetGroup]);

  const matches = useMemo(() => {
    return donors
      .filter((d) => {
        if (!compatibleGroups.includes(d.bloodGroup)) return false;
        if (!d.available) return false;
        if (d.distanceKm > radiusKm) return false;
        if (onlyEligible && !calculateEligibility(d.lastDonationDate, 90).eligible) return false;
        return true;
      })
      .sort((a, b) => a.distanceKm - b.distanceKm);
  }, [compatibleGroups, donors, onlyEligible, radiusKm]);

  const handleAutoExpand = () => {
    const next = RADII.find((r) => r > radiusKm);
    if (next) setRadiusKm(next);
  };

  return (
    <div className="ll-page">
      <div className="ll-page-head">
        <div>
          <h2>Smart Emergency Donor Radar</h2>
          <p className="ll-muted">
            Privacy-first compatible donor discovery with configurable search radii and automatic expansion when matches are low.
          </p>
        </div>
        {isDemo && <span className="ll-demo-chip">DEMO RADAR</span>}
      </div>

      <div className="ll-card">
        <div className="ll-filter-bar">
          <label className="ll-field-inline">
            <span>Required Group</span>
            <select className="ll-input" value={targetGroup} onChange={(e) => setTargetGroup(e.target.value as BloodGroup)}>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>{bg}</option>
              ))}
            </select>
          </label>

          <div className="ll-chip-row">
            {RADII.map((r) => (
              <button
                key={r}
                type="button"
                className={`ll-chip ${radiusKm === r ? 'active' : ''}`}
                onClick={() => setRadiusKm(r)}
              >
                {r} km
              </button>
            ))}
          </div>

          <label className="ll-check-inline">
            <input type="checkbox" checked={onlyEligible} onChange={(e) => setOnlyEligible(e.target.checked)} />
            90-day eligible only
          </label>
        </div>

        <div className="ll-radar-layout">
          {/* Anonymized SVG Radar Plot */}
          <div className="ll-radar-visual" aria-label="Anonymized donor radar plot">
            <svg viewBox="0 0 260 260" className="ll-radar-svg">
              <circle cx="130" cy="130" r="115" fill="#fef2f2" stroke="#fecaca" />
              <circle cx="130" cy="130" r="78" fill="none" stroke="#fca5a5" strokeDasharray="4 4" />
              <circle cx="130" cy="130" r="42" fill="none" stroke="#f87171" strokeDasharray="4 4" />
              <circle cx="130" cy="130" r="7" fill="#172554" />
              <text x="130" y="149" textAnchor="middle" fontSize="9" fill="#172554" fontWeight="700">
                Hospital
              </text>
              <text x="130" y="24" textAnchor="middle" fontSize="9" fill="#991b1b">
                {radiusKm} km
              </text>
              {matches.map((d, idx) => {
                const angle = (idx * 2.399) % (Math.PI * 2);
                const r = Math.max(18, Math.min(104, (d.distanceKm / Math.max(1, radiusKm)) * 102));
                const x = 130 + Math.cos(angle) * r;
                const y = 130 + Math.sin(angle) * r;
                return (
                  <g key={d.id}>
                    <circle cx={x} cy={y} r="13" fill="rgba(16,185,129,0.18)" />
                    <circle cx={x} cy={y} r="5.5" fill="#059669" stroke="#ffffff" strokeWidth="1.5" />
                  </g>
                );
              })}
            </svg>
            <p className="ll-muted" style={{ textAlign: 'center', fontSize: '0.72rem' }}>
              <ShieldCheck size={12} style={{ verticalAlign: '-2px' }} /> Approximate zones only — exact donor coordinates are never exposed publicly.
            </p>
          </div>

          <div className="ll-radar-results">
            <div className="ll-card-head">
              <div className="ll-card-title">
                <Radar size={16} color="#c62828" />
                <span>{matches.length} compatible donor(s) within {radiusKm} km</span>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {matches.length < 2 && radiusKm < 50 && (
                  <button type="button" className="ll-btn ll-btn-outline" onClick={handleAutoExpand}>
                    Auto-Expand Radius
                  </button>
                )}
                <button
                  type="button"
                  className="ll-btn ll-btn-primary"
                  disabled={matches.length === 0}
                  onClick={() => {
                    setDispatchedCount(matches.length);
                    onDispatchAlert({ bloodGroup: targetGroup, radiusKm, count: matches.length });
                  }}
                >
                  <BellRing size={14} /> Notify {matches.length} Donor(s)
                </button>
              </div>
            </div>
            <p className="ll-muted" style={{ fontSize: '0.78rem', marginBottom: 8 }}>
              Compatible ABO/Rh donor types for <strong>{targetGroup}</strong>: {compatibleGroups.join(', ')} (confirm final cross-match with transfusion service).
            </p>
            {dispatchedCount !== null && (
              <div className="ll-alert-ok">
                Alert broadcast sent to {dispatchedCount} consenting donor(s) within {radiusKm} km.
              </div>
            )}

            <div className="ll-stack-sm" style={{ marginTop: 10 }}>
              {matches.map((d) => {
                const elig = calculateEligibility(d.lastDonationDate, 90);
                return (
                  <div key={d.id} className="ll-donor-row">
                    <div>
                      <strong>{d.fullName}</strong>{' '}
                      <span className="ll-blood-pill">{d.bloodGroup}</span>
                      <div className="ll-muted" style={{ fontSize: '0.76rem' }}>
                        ~{d.distanceKm.toFixed(1)} km · {d.city} · {d.phoneMasked}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span className={`ll-status-pill ${elig.eligible ? 'll-st-sufficient' : 'll-st-low'}`}>
                        {elig.eligible ? 'Potentially Eligible' : `Wait ${elig.daysRemaining}d`}
                      </span>
                      <div className="ll-muted" style={{ fontSize: '0.72rem', marginTop: 2 }}>
                        {d.donationsCompleted} donations
                      </div>
                    </div>
                  </div>
                );
              })}
              {matches.length === 0 && (
                <div className="ll-empty-sm">
                  No consenting eligible donors inside {radiusKm} km. Try expanding the search radius above.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
