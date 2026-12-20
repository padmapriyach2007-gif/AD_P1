import { useEffect, useState } from 'react';
import { AlertTriangle, Send, Siren, X } from 'lucide-react';
import {
  BLOOD_GROUPS,
  type BloodFacility,
  type BloodGroup,
  type EmergencyRequest,
  type UrgencyLevel,
} from '../../types/bloodlink';

interface EmergencyRequestModalProps {
  open: boolean;
  prefillFacility: BloodFacility | null;
  defaultBloodGroup: BloodGroup;
  defaultPhone: string;
  onClose: () => void;
  onSubmit: (request: Omit<EmergencyRequest, 'id' | 'status' | 'createdAt'>) => void;
}

export function EmergencyRequestModal({
  open,
  prefillFacility,
  defaultBloodGroup,
  defaultPhone,
  onClose,
  onSubmit,
}: EmergencyRequestModalProps) {
  const [patientName, setPatientName] = useState('');
  const [bloodGroup, setBloodGroup] = useState<BloodGroup>(defaultBloodGroup);
  const [unitsNeeded, setUnitsNeeded] = useState(2);
  const [urgency, setUrgency] = useState<UrgencyLevel>('Critical');
  const [hospitalName, setHospitalName] = useState('');
  const [locationText, setLocationText] = useState('');
  const [contactPhone, setContactPhone] = useState(defaultPhone);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setBloodGroup(defaultBloodGroup);
    setContactPhone(defaultPhone);
    if (prefillFacility) {
      setHospitalName(prefillFacility.name);
      setLocationText(prefillFacility.address || `${prefillFacility.coords.lat.toFixed(4)}, ${prefillFacility.coords.lng.toFixed(4)}`);
    } else {
      setHospitalName('');
      setLocationText('');
    }
  }, [defaultBloodGroup, defaultPhone, open, prefillFacility]);

  if (!open) return null;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!patientName.trim()) {
      setError('Please enter the patient name or reference ID.');
      return;
    }
    if (!hospitalName.trim()) {
      setError('Please specify the hospital or blood bank name.');
      return;
    }
    if (!contactPhone.trim()) {
      setError('Please provide a reachable contact number.');
      return;
    }

    onSubmit({
      patientName: patientName.trim(),
      bloodGroup,
      unitsNeeded: Math.max(1, Math.min(20, unitsNeeded)),
      urgency,
      hospitalName: hospitalName.trim(),
      locationText: locationText.trim() || hospitalName.trim(),
      coords: prefillFacility?.coords,
      facilityId: prefillFacility?.id,
      contactPhone: contactPhone.trim(),
      notes: notes.trim(),
    });

    setPatientName('');
    setNotes('');
    setUnitsNeeded(2);
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Emergency blood request form"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <div className="fc-badge-row">
              <span className="badge-pill blood">
                <Siren size={12} />
                Emergency Request
              </span>
            </div>
            <h2 className="modal-title">Request Blood Now</h2>
          </div>
          <button
            type="button"
            className="fc-close-btn"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            <div className="disclaimer-banner">
              <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                <strong>Local preview mode:</strong> Requests submitted here are saved to your
                browser&apos;s emergency tracker and are not dispatched to external hospitals. For
                life-threatening emergencies, call local emergency services immediately.
              </span>
            </div>

            {error && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--color-primary-soft)',
                  color: 'var(--color-primary)',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                }}
              >
                {error}
              </div>
            )}

            <div className="form-field">
              <label className="form-label">Required Blood Group *</label>
              <div className="blood-group-grid">
                {BLOOD_GROUPS.map((group) => (
                  <button
                    key={group}
                    type="button"
                    className={`blood-tile-btn ${bloodGroup === group ? 'active' : ''}`}
                    onClick={() => setBloodGroup(group)}
                  >
                    {group}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-grid-2">
              <div className="form-field">
                <label className="form-label" htmlFor="req-patient">
                  Patient Name / Case ID *
                </label>
                <input
                  id="req-patient"
                  className="input-field"
                  placeholder="e.g. A. Sharma / Case #204"
                  value={patientName}
                  onChange={(e) => setPatientName(e.target.value)}
                />
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="req-phone">
                  Contact Phone *
                </label>
                <input
                  id="req-phone"
                  className="input-field"
                  type="tel"
                  placeholder="+91 98765 43210"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                />
              </div>
            </div>

            <div className="form-grid-2">
              <div className="form-field">
                <label className="form-label" htmlFor="req-units">
                  Units Needed
                </label>
                <input
                  id="req-units"
                  className="input-field"
                  type="number"
                  min={1}
                  max={20}
                  value={unitsNeeded}
                  onChange={(e) => setUnitsNeeded(Number(e.target.value) || 1)}
                />
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="req-urgency">
                  Urgency Level
                </label>
                <select
                  id="req-urgency"
                  className="select-field"
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as UrgencyLevel)}
                >
                  <option value="Critical">Critical (Immediate)</option>
                  <option value="Urgent">Urgent (Within 24 hrs)</option>
                  <option value="Scheduled">Scheduled (Planned)</option>
                </select>
              </div>
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="req-hospital">
                Hospital / Blood Bank *
              </label>
              <input
                id="req-hospital"
                className="input-field"
                placeholder="Enter hospital or blood bank name"
                value={hospitalName}
                onChange={(e) => setHospitalName(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="req-location">
                Address / Ward / Landmark
              </label>
              <input
                id="req-location"
                className="input-field"
                placeholder="Street address, ward, or city"
                value={locationText}
                onChange={(e) => setLocationText(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="req-notes">
                Additional Notes
              </label>
              <textarea
                id="req-notes"
                className="textarea-field"
                rows={2}
                placeholder="Component type (whole blood, platelets, plasma), attendant instructions…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              <Send size={15} />
              Publish Request
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
