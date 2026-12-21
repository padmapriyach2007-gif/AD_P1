import { useState } from 'react';
import { Copy, Megaphone, PlusCircle } from 'lucide-react';
import { BLOOD_GROUPS, type BloodGroup } from '../../types/bloodlink';
import {
  COMPONENT_TYPES,
  type BloodComponentType,
  type CampaignItem,
  type PriorityLevel,
} from '../../types/platform';
import { QrBadge } from './QrBadge';

interface CampaignsViewProps {
  campaigns: CampaignItem[];
  canCreate: boolean;
  isDemo: boolean;
  onCreateCampaign: (campaign: Omit<CampaignItem, 'id' | 'fulfilledUnits' | 'responseCount' | 'status'>) => void;
  onPledgeCampaign: (campaignId: string) => void;
  onCopyShareLink: (title: string) => void;
}

export function CampaignsView({
  campaigns,
  canCreate,
  isDemo,
  onCreateCampaign,
  onPledgeCampaign,
  onCopyShareLink,
}: CampaignsViewProps) {
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [bloodGroup, setBloodGroup] = useState<BloodGroup>('O-');
  const [componentType, setComponentType] = useState<BloodComponentType>('Whole Blood');
  const [requiredUnits, setRequiredUnits] = useState(10);
  const [hospitalName, setHospitalName] = useState('');
  const [city, setCity] = useState('');
  const [urgency, setUrgency] = useState<PriorityLevel>('Critical');
  const [endDate, setEndDate] = useState(() => new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !hospitalName.trim()) return;
    onCreateCampaign({
      title: title.trim(),
      description: `Targeted ${bloodGroup} ${componentType} donation campaign.`,
      bloodGroup,
      componentType,
      requiredUnits,
      hospitalName: hospitalName.trim(),
      locationText: city.trim() || hospitalName.trim(),
      city: city.trim() || 'Local Region',
      urgency,
      startDate: new Date().toISOString().slice(0, 10),
      endDate,
      isDemo,
    });
    setTitle('');
    setHospitalName('');
    setShowForm(false);
  };

  return (
    <div className="ll-page">
      <div className="ll-page-head">
        <div>
          <h2>Emergency Blood Donation Campaigns</h2>
          <p className="ll-muted">
            Coordinate targeted hospital drives with shareable links, QR codes, and automatic closure once fulfilled.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {isDemo && <span className="ll-demo-chip">DEMO CAMPAIGNS</span>}
          {canCreate && (
            <button type="button" className="ll-btn ll-btn-primary" onClick={() => setShowForm((s) => !s)}>
              <PlusCircle size={15} /> {showForm ? 'Close Form' : 'Launch Campaign'}
            </button>
          )}
        </div>
      </div>

      {showForm && (
        <form className="ll-card" onSubmit={submit}>
          <div className="ll-form-grid">
            <label className="ll-field">
              <span>Campaign Title *</span>
              <input className="ll-input" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="O-negative urgently required" />
            </label>
            <label className="ll-field">
              <span>Hospital *</span>
              <input className="ll-input" required value={hospitalName} onChange={(e) => setHospitalName(e.target.value)} placeholder="Hospital name" />
            </label>
            <label className="ll-field">
              <span>City</span>
              <input className="ll-input" value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" />
            </label>
            <label className="ll-field">
              <span>Blood Group</span>
              <select className="ll-input" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value as BloodGroup)}>
                {BLOOD_GROUPS.map((bg) => (
                  <option key={bg} value={bg}>{bg}</option>
                ))}
              </select>
            </label>
            <label className="ll-field">
              <span>Component</span>
              <select className="ll-input" value={componentType} onChange={(e) => setComponentType(e.target.value as BloodComponentType)}>
                {COMPONENT_TYPES.map((ct) => (
                  <option key={ct} value={ct}>{ct}</option>
                ))}
              </select>
            </label>
            <label className="ll-field">
              <span>Required Units</span>
              <input type="number" min={1} max={200} className="ll-input" value={requiredUnits} onChange={(e) => setRequiredUnits(Math.max(1, Number(e.target.value) || 1))} />
            </label>
            <label className="ll-field">
              <span>Urgency</span>
              <select className="ll-input" value={urgency} onChange={(e) => setUrgency(e.target.value as PriorityLevel)}>
                <option value="Critical">Critical</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Normal">Normal</option>
              </select>
            </label>
            <label className="ll-field">
              <span>End Date</span>
              <input type="date" className="ll-input" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </label>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
            <button type="submit" className="ll-btn ll-btn-primary">Publish Campaign</button>
          </div>
        </form>
      )}

      <div className="ll-campaign-grid">
        {campaigns.map((camp) => {
          const pct = Math.min(100, Math.round((camp.fulfilledUnits / Math.max(1, camp.requiredUnits)) * 100));
          return (
            <div key={camp.id} className="ll-card ll-campaign-card">
              <div className="ll-campaign-main">
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span className="ll-blood-pill">{camp.bloodGroup}</span>
                  <span className={`ll-status-pill ${camp.status === 'fulfilled' ? 'll-st-sufficient' : camp.urgency === 'Critical' ? 'll-st-critical' : 'll-st-low'}`}>
                    {camp.status === 'fulfilled' ? 'Fulfilled & Closed' : camp.urgency}
                  </span>
                  <span className="ll-muted" style={{ fontSize: '0.74rem' }}>{camp.componentType}</span>
                </div>
                <h3 style={{ margin: '8px 0 4px' }}>{camp.title}</h3>
                <p className="ll-muted">{camp.hospitalName} · {camp.city} · Ends {camp.endDate}</p>

                <div className="ll-progress-wrap">
                  <div className="ll-progress-bar">
                    <div className="ll-progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="ll-progress-meta">
                    <span><strong>{camp.fulfilledUnits}</strong> / {camp.requiredUnits} units fulfilled ({pct}%)</span>
                    <span>{camp.responseCount} donor responses</span>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="ll-btn ll-btn-primary"
                    disabled={camp.status !== 'active'}
                    onClick={() => onPledgeCampaign(camp.id)}
                  >
                    <Megaphone size={14} /> {camp.status === 'active' ? 'Pledge 1 Unit' : 'Campaign Closed'}
                  </button>
                  <button
                    type="button"
                    className="ll-btn ll-btn-outline"
                    onClick={() => onCopyShareLink(camp.title)}
                  >
                    <Copy size={14} /> Copy Share Link
                  </button>
                </div>
              </div>
              <QrBadge value={`LIFELINK360:CAMPAIGN:${camp.id}`} size={94} label="Scan to share" />
            </div>
          );
        })}
      </div>
    </div>
  );
}
