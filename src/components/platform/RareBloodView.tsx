import { useMemo, useState } from 'react';
import { Dna, Lock, PhoneCall, ShieldAlert } from 'lucide-react';
import type { BloodGroup } from '../../types/bloodlink';
import type { LiveDonorRecord } from '../../types/platform';
import { calculateEligibility } from '../../services/lifelinkLogic';

const RARE_GROUPS: BloodGroup[] = ['O-', 'AB-', 'B-', 'A-'];

interface RareBloodViewProps {
  donors: LiveDonorRecord[];
  isDemo: boolean;
  onRequestCoordination: (donor: LiveDonorRecord) => void;
}

export function RareBloodView({ donors, isDemo, onRequestCoordination }: RareBloodViewProps) {
  const [groupFilter, setGroupFilter] = useState<'ALL' | BloodGroup>('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  const rareMatches = useMemo(() => {
    return donors.filter((d) => {
      const isRare = RARE_GROUPS.includes(d.bloodGroup) || Boolean(d.rarePhenotype);
      if (!isRare) return false;
      if (groupFilter !== 'ALL' && d.bloodGroup !== groupFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const hay = `${d.bloodGroup} ${d.rarePhenotype || ''} ${d.city}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [donors, groupFilter, searchTerm]);

  return (
    <div className="ll-page">
      <div className="ll-page-head">
        <div>
          <h2>Rare Blood Group &amp; Uncommon Phenotype Finder</h2>
          <p className="ll-muted">
            Privacy-protected registry lookup for Rh-negative and rare phenotype profiles via authorized transfusion coordination.
          </p>
        </div>
        {isDemo && <span className="ll-demo-chip">DEMO REGISTRY</span>}
      </div>

      <div className="ll-alert-warn" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <ShieldAlert size={16} />
        <span>
          Final compatibility for rare phenotypes must be determined by qualified transfusion services — never solely by ABO/Rh labels.
        </span>
      </div>

      <div className="ll-card">
        <div className="ll-filter-bar">
          <div className="ll-chip-row">
            <button type="button" className={`ll-chip ${groupFilter === 'ALL' ? 'active' : ''}`} onClick={() => setGroupFilter('ALL')}>
              All Rare
            </button>
            {RARE_GROUPS.map((bg) => (
              <button
                key={bg}
                type="button"
                className={`ll-chip ${groupFilter === bg ? 'active' : ''}`}
                onClick={() => setGroupFilter(bg)}
              >
                {bg}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="ll-input"
            style={{ minWidth: 220 }}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search phenotype (e.g. Kell-neg, Rh-null) or city"
          />
        </div>

        <div className="ll-stack-sm" style={{ marginTop: 12 }}>
          {rareMatches.map((donor) => {
            const elig = calculateEligibility(donor.lastDonationDate, 90);
            return (
              <div key={donor.id} className="ll-donor-row">
                <div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Dna size={15} color="#c62828" />
                    <strong>{donor.fullName}</strong>
                    <span className="ll-blood-pill">{donor.bloodGroup}</span>
                    {donor.rarePhenotype && (
                      <span className="ll-badge ll-badge-navy">{donor.rarePhenotype}</span>
                    )}
                  </div>
                  <div className="ll-muted" style={{ fontSize: '0.78rem', marginTop: 4 }}>
                    <Lock size={11} style={{ verticalAlign: '-1px' }} /> {donor.city} (~{donor.distanceKm} km) · Contact masked ({donor.phoneMasked})
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span className={`ll-status-pill ${elig.eligible ? 'll-st-sufficient' : 'll-st-low'}`}>
                    {elig.eligible ? 'Potentially Eligible' : `${elig.daysRemaining}d cooldown`}
                  </span>
                  <button
                    type="button"
                    className="ll-btn ll-btn-outline"
                    onClick={() => onRequestCoordination(donor)}
                  >
                    <PhoneCall size={13} /> Request Bank Coordination
                  </button>
                </div>
              </div>
            );
          })}
          {rareMatches.length === 0 && (
            <div className="ll-empty-sm">No matching rare donor profiles found.</div>
          )}
        </div>
      </div>
    </div>
  );
}
