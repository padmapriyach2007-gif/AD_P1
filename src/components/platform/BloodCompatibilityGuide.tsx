import { useState } from 'react';
import { BookOpen, Info, ShieldAlert } from 'lucide-react';
import {
  ALL_BLOOD_GROUPS,
  BLOOD_GROUP_GUIDE,
  getCompatibleDonorGroupsForComponent,
  getCompatibleRecipientGroups,
} from '../../services/compatibility';

const GUIDE_COMPONENTS = ['PRBC / Whole Blood', 'Plasma / FFP', 'Platelets'] as const;

export function BloodCompatibilityGuide() {
  const [component, setComponent] = useState<(typeof GUIDE_COMPONENTS)[number]>('PRBC / Whole Blood');
  const queryComp = component === 'PRBC / Whole Blood' ? 'PRBC' : component === 'Plasma / FFP' ? 'Plasma' : 'Platelets';
  const sampleNote = getCompatibleDonorGroupsForComponent('O-', queryComp).ruleNote;

  return (
    <div className="ll-page">
      <div className="ll-page-head">
        <div>
          <h2>
            <BookOpen size={20} color="#c62828" style={{ verticalAlign: '-3px', marginRight: 6 }} />
            Blood Group &amp; Component Compatibility Guide
          </h2>
          <p className="ll-muted">
            Compatibility depends on the blood component — red blood cells and plasma follow opposite ABO rules.
          </p>
        </div>
      </div>

      <div className="ll-alert-warn" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <ShieldAlert size={16} />
        <span>
          <strong>Medical disclaimer:</strong> O-negative red cells are commonly used as emergency universal donor RBCs and AB-positive can receive RBCs from all ABO/Rh groups, while AB plasma is universally compatible. <strong>Final transfusion compatibility must always be confirmed by the hospital through blood grouping and crossmatching.</strong>
        </span>
      </div>

      <div className="ll-card">
        <div className="ll-filter-bar">
          <span className="ll-filter-label">View Compatibility For:</span>
          <div className="ll-chip-row">
            {GUIDE_COMPONENTS.map((c) => (
              <button
                key={c}
                type="button"
                className={`ll-chip ${component === c ? 'active' : ''}`}
                onClick={() => setComponent(c)}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
        <p className="ll-muted" style={{ marginBottom: 12 }}>
          <Info size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
          {sampleNote}
        </p>

        <div className="ll-table-wrap">
          <table className="ll-table">
            <thead>
              <tr>
                <th>Blood Group</th>
                <th>Rh Classification</th>
                <th>Can Receive From ({component})</th>
                <th>Can Donate To ({component})</th>
              </tr>
            </thead>
            <tbody>
              {ALL_BLOOD_GROUPS.map((bg) => {
                const donors = getCompatibleDonorGroupsForComponent(bg, queryComp).groups;
                const recipients = getCompatibleRecipientGroups(bg, queryComp);
                const meta = BLOOD_GROUP_GUIDE.find((x) => x.group === bg);
                return (
                  <tr key={bg}>
                    <td>
                      <span className="ll-blood-pill">{bg}</span>{' '}
                      <strong style={{ marginLeft: 4 }}>{meta?.name}</strong>
                    </td>
                    <td>{meta?.rhType}</td>
                    <td>{donors.join(', ')}</td>
                    <td>{recipients.join(', ')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="ll-campaign-grid">
        {BLOOD_GROUP_GUIDE.map((item) => {
          const rbcDonors = getCompatibleDonorGroupsForComponent(item.group, 'PRBC').groups;
          const rbcRecip = getCompatibleRecipientGroups(item.group, 'PRBC');
          return (
            <div key={item.group} className="ll-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="ll-blood-pill" style={{ fontSize: '0.92rem' }}>{item.group}</span>
                <span className="ll-badge ll-badge-navy">{item.rhType}</span>
              </div>
              <h3 style={{ margin: '0 0 4px', color: '#172554' }}>{item.name}</h3>
              <p className="ll-muted" style={{ fontSize: '0.8rem', marginBottom: 8 }}>{item.note}</p>
              <div style={{ fontSize: '0.78rem', color: '#334155' }}>
                <div><strong>RBC receive from:</strong> {rbcDonors.join(', ')}</div>
                <div><strong>RBC donate to:</strong> {rbcRecip.join(', ')}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
