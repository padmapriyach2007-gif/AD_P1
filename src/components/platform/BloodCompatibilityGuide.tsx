import { useState } from 'react';
import { BookOpen, Info, ShieldAlert } from 'lucide-react';
import type { BloodGroup } from '../../types/bloodlink';
import {
  ALL_BLOOD_GROUPS,
  BLOOD_GROUP_GUIDE,
  getCompatibleDonorGroupsForComponent,
  getCompatibleRecipientGroups,
} from '../../services/compatibility';

type GuideTab = 'rbc' | 'plasma' | 'whole';

function BloodBagSvg({
  group,
  isPlasma = false,
  size = 96,
}: {
  group: BloodGroup;
  isPlasma?: boolean;
  size?: number;
}) {
  const gradId = `bag-liq-${group.replace('+', 'p').replace('-', 'n')}-${isPlasma ? 'pl' : 'rbc'}`;
  const topColor = isPlasma ? '#f59e0b' : '#dc2626';
  const midColor = isPlasma ? '#d97706' : '#991b1b';
  const botColor = isPlasma ? '#92400e' : '#580812';
  const tagText = isPlasma ? 'FFP / PLASMA' : 'CPD-A1 • RBC';
  const rhText = group.endsWith('+') ? 'RhD POSITIVE' : 'RhD NEGATIVE';
  const rhColor = group.endsWith('+') ? '#991b1b' : '#1e3a8a';

  return (
    <svg
      width={size}
      height={Math.round(size * 1.24)}
      viewBox="0 0 110 136"
      role="img"
      aria-label={`${group} medical blood collection bag`}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={topColor} />
          <stop offset="52%" stopColor={midColor} />
          <stop offset="100%" stopColor={botColor} />
        </linearGradient>
        <linearGradient id="pvc-sheen" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.46" />
          <stop offset="22%" stopColor="#ffffff" stopOpacity="0.1" />
          <stop offset="80%" stopColor="#ffffff" stopOpacity="0.04" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0.28" />
        </linearGradient>
      </defs>

      {/* Top medical tubing */}
      <path d="M40 20 V6 C40 3 44 2 48 2" stroke="#cbd5e1" strokeWidth="4" strokeLinecap="round" fill="none" />
      <path d="M40 20 V6" stroke={topColor} strokeWidth="2" strokeOpacity="0.7" />
      <rect x="64" y="9" width="12" height="12" rx="3" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1" />
      <rect x="33" y="13" width="14" height="8" rx="2" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1" />

      {/* Translucent PVC outer pouch */}
      <rect x="13" y="19" width="84" height="106" rx="18" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="2" />
      {/* Hanging eyelets */}
      <circle cx="29" cy="29" r="3.4" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.2" />
      <circle cx="81" cy="29" r="3.4" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.2" />

      {/* Realistic liquid level */}
      <path
        d="M19 42 Q55 36 91 42 L91 107 Q91 119 79 119 L31 119 Q19 119 19 107 Z"
        fill={`url(#${gradId})`}
      />
      {/* Meniscus liquid highlight */}
      <path d="M21 42 Q55 38 89 42" stroke="#ffffff" strokeOpacity="0.35" strokeWidth="2" fill="none" />
      {/* Subtle blood cell circles inside liquid */}
      <circle cx="29" cy="103" r="4.5" fill="#000000" fillOpacity="0.12" />
      <circle cx="82" cy="108" r="5" fill="#000000" fillOpacity="0.12" />
      <circle cx="34" cy="48" r="3" fill="#ffffff" fillOpacity="0.14" />

      {/* Medical Barcode Label */}
      <rect x="24" y="51" width="62" height="50" rx="6" fill="#ffffff" fillOpacity="0.96" stroke="#e2e8f0" strokeWidth="1" />
      <text x="55" y="61" textAnchor="middle" fontSize="6.4" fontWeight="700" fill="#64748b" letterSpacing="0.6">
        {tagText}
      </text>
      <text x="55" y="81" textAnchor="middle" fontSize="22" fontWeight="900" fill="#0f172a" fontFamily="Manrope, Inter, sans-serif">
        {group}
      </text>
      <text x="55" y="90.5" textAnchor="middle" fontSize="5.8" fontWeight="800" fill={rhColor} letterSpacing="0.5">
        {rhText}
      </text>
      {/* Tiny crisp barcode */}
      <path
        d="M34 94 H36 M38 94 H39 M41 94 H44 M46 94 H47 M49 94 H52 M54 94 H56 M58 94 H61 M63 94 H64 M66 94 H69 M71 94 H73 M75 94 H76"
        stroke="#0f172a"
        strokeWidth="3.2"
      />

      {/* Specular PVC glass sheen */}
      <rect x="13" y="19" width="84" height="106" rx="18" fill="url(#pvc-sheen)" pointerEvents="none" />
      {/* Bottom outlet port */}
      <rect x="49" y="123" width="12" height="10" rx="3" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1" />
      <line x1="55" y1="125" x2="55" y2="132" stroke={midColor} strokeWidth="2.5" strokeOpacity="0.7" />
    </svg>
  );
}

export function BloodCompatibilityGuide() {
  const [activeTab, setActiveTab] = useState<GuideTab>('rbc');
  const [selectedGroup, setSelectedGroup] = useState<BloodGroup>('O+');

  const queryComp = activeTab === 'plasma' ? 'Plasma' : 'PRBC';
  const isPlasma = activeTab === 'plasma';
  const selectedMeta = BLOOD_GROUP_GUIDE.find((g) => g.group === selectedGroup)!;
  const rbcReceive = getCompatibleDonorGroupsForComponent(selectedGroup, 'PRBC').groups;
  const rbcDonate = getCompatibleRecipientGroups(selectedGroup, 'PRBC');
  const plasmaReceive = getCompatibleDonorGroupsForComponent(selectedGroup, 'Plasma').groups;
  const plasmaDonate = getCompatibleRecipientGroups(selectedGroup, 'Plasma');

  return (
    <div className="cg-page">
      <div className="cg-header">
        <div>
          <h2>
            <BookOpen size={20} color="#c62828" style={{ verticalAlign: '-3px', marginRight: 7 }} />
            Blood Group &amp; Component Compatibility Guide
          </h2>
          <p>
            Select any realistic blood collection bag card below to explore component-specific compatibility in place.
          </p>
        </div>

        <div className="cg-seg-bar" role="tablist" aria-label="Compatibility category">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'rbc'}
            className={`cg-seg-btn ${activeTab === 'rbc' ? 'active' : ''}`}
            onClick={() => setActiveTab('rbc')}
          >
            <span>🩸 Red Blood Cell Compatibility</span>
            <small>PRBC receive &amp; donate rules</small>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'plasma'}
            className={`cg-seg-btn plasma ${activeTab === 'plasma' ? 'active' : ''}`}
            onClick={() => setActiveTab('plasma')}
          >
            <span>🟡 Plasma Compatibility</span>
            <small>Reverse ABO rules (FFP / Plasma)</small>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'whole'}
            className={`cg-seg-btn whole ${activeTab === 'whole' ? 'active' : ''}`}
            onClick={() => setActiveTab('whole')}
          >
            <span>🏥 Whole Blood Notes</span>
            <small>Stricter ABO-identical matching</small>
          </button>
        </div>
      </div>

      {/* 8 Interactive Realistic Blood Bag Cards */}
      <div className="cg-bag-grid">
        {ALL_BLOOD_GROUPS.map((bg) => {
          const meta = BLOOD_GROUP_GUIDE.find((g) => g.group === bg)!;
          const receive = getCompatibleDonorGroupsForComponent(bg, queryComp).groups;
          const donate = getCompatibleRecipientGroups(bg, queryComp);
          const isNeg = bg.endsWith('-');

          return (
            <button
              key={bg}
              type="button"
              className={`cg-bag-card ${selectedGroup === bg ? 'selected' : ''}`}
              onClick={() => setSelectedGroup(bg)}
              aria-pressed={selectedGroup === bg}
            >
              <span className="cg-info-dot" aria-hidden="true">
                <Info size={13} />
              </span>
              <BloodBagSvg group={bg} isPlasma={isPlasma} size={86} />
              <span className={`cg-rh-pill ${isNeg ? 'neg' : ''}`}>{meta.rhType}</span>
              <h3 className="cg-card-title">{meta.name} ({bg})</h3>

              <div className="cg-chip-block">
                <div className="cg-chip-heading">
                  Can Receive ({isPlasma ? 'Plasma' : 'RBC'})
                </div>
                <div className="cg-chip-list">
                  {receive.map((r) => (
                    <span key={r} className={`cg-bg-chip ${isPlasma ? 'plasma' : ''}`}>{r}</span>
                  ))}
                </div>
              </div>

              <div className="cg-chip-block">
                <div className="cg-chip-heading">
                  Can Donate To ({isPlasma ? 'Plasma' : 'RBC'})
                </div>
                <div className="cg-chip-list">
                  {donate.map((d) => (
                    <span key={d} className="cg-bg-chip donate">{d}</span>
                  ))}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Expanded Interactive Compatibility Panel */}
      <div className="cg-detail-panel" role="region" aria-label={`${selectedMeta.name} compatibility details`}>
        <BloodBagSvg group={selectedGroup} isPlasma={isPlasma} size={134} />
        <div style={{ width: '100%' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0, fontSize: '1.35rem', color: '#172554' }}>
              {selectedMeta.name} ({selectedGroup})
            </h3>
            <span className={`cg-rh-pill ${selectedGroup.endsWith('-') ? 'neg' : ''}`}>
              {selectedMeta.rhType}
            </span>
          </div>
          <p style={{ margin: '6px 0 0', fontSize: '0.86rem', color: '#475569' }}>
            {selectedMeta.note}
          </p>

          <div className="cg-detail-grid">
            <div className="cg-detail-box">
              <h4>Red Blood Cell Compatibility (PRBC)</h4>
              <div className="cg-chip-heading">Can receive from</div>
              <div className="cg-chip-list left" style={{ marginBottom: 8 }}>
                {rbcReceive.map((g) => (
                  <span key={g} className="cg-bg-chip">{g}</span>
                ))}
              </div>
              <div className="cg-chip-heading">Can donate to</div>
              <div className="cg-chip-list left">
                {rbcDonate.map((g) => (
                  <span key={g} className="cg-bg-chip donate">{g}</span>
                ))}
              </div>
            </div>

            <div className="cg-detail-box">
              <h4>Plasma Compatibility (FFP / Plasma)</h4>
              <div className="cg-chip-heading">Can receive from</div>
              <div className="cg-chip-list left" style={{ marginBottom: 8 }}>
                {plasmaReceive.map((g) => (
                  <span key={g} className="cg-bg-chip plasma">{g}</span>
                ))}
              </div>
              <div className="cg-chip-heading">Can donate to</div>
              <div className="cg-chip-list left">
                {plasmaDonate.map((g) => (
                  <span key={g} className="cg-bg-chip donate">{g}</span>
                ))}
              </div>
            </div>
          </div>

          <div className="cg-whole-note">
            <strong>Whole Blood Consideration:</strong> Whole blood contains <em>both</em> red blood cells and donor plasma antibodies, so its compatibility is stricter than packed red blood cells (PRBC) alone. ABO-identical whole blood is strongly preferred except in clinician-approved emergencies.
          </div>
        </div>
      </div>

      <div className="cg-disclaimer">
        <ShieldAlert size={15} style={{ verticalAlign: '-3px', marginRight: 6 }} />
        <strong>Medical Disclaimer:</strong> Red blood cell, plasma, and whole blood compatibility rules differ. The charts above provide educational reference only. <strong>Final transfusion compatibility must always be confirmed by qualified hospital personnel through laboratory blood grouping, antibody screening, and crossmatching.</strong>
      </div>
    </div>
  );
}
