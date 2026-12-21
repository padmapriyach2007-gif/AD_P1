import { useEffect, useState } from 'react';
import { AlertTriangle, MapPin, Send, Siren, X } from 'lucide-react';
import {
  BLOOD_GROUPS,
  type BloodFacility,
  type BloodGroup,
  type Coordinates,
  type UrgencyLevel,
} from '../../types/bloodlink';

interface EmergencyRequestModalProps {
  open: boolean;
  prefillFacility: BloodFacility | null;
  currentCoords: Coordinates | null;
  pickedCoords?: Coordinates | null;
  currentLocationLabel: string | null;
  nearbyFacilities: BloodFacility[];
  defaultBloodGroup: BloodGroup;
  defaultPhone: string;
  onClose: () => void;
  onRequestMapPick?: () => void;
  onSubmit: (payload: {
    patientName: string;
    bloodGroup: BloodGroup;
    unitsNeeded: number;
    urgency: UrgencyLevel;
    hospitalName: string;
    hospitalPlaceId?: string | null;
    locationText: string;
    coords: Coordinates | null;
    contactPhone: string;
    notes: string;
  }) => Promise<void> | void;
}

export function EmergencyRequestModal({
  open,
  prefillFacility,
  currentCoords,
  pickedCoords,
  currentLocationLabel,
  nearbyFacilities,
  defaultBloodGroup,
  defaultPhone,
  onClose,
  onRequestMapPick,
  onSubmit,
}: EmergencyRequestModalProps) {
  const [patientName, setPatientName] = useState('');
  const [bloodGroup, setBloodGroup] = useState<BloodGroup>(defaultBloodGroup);
  const [unitsNeeded, setUnitsNeeded] = useState(2);
  const [urgency, setUrgency] = useState<UrgencyLevel>('Critical');
  const [hospitalName, setHospitalName] = useState('');
  const [hospitalPlaceId, setHospitalPlaceId] = useState<string | null>(null);
  const [locationText, setLocationText] = useState('');
  const [latInput, setLatInput] = useState('');
  const [lngInput, setLngInput] = useState('');
  const [contactPhone, setContactPhone] = useState(defaultPhone);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setBloodGroup(defaultBloodGroup);
    setContactPhone(defaultPhone);
    if (pickedCoords) {
      setLatInput(pickedCoords.lat.toFixed(6));
      setLngInput(pickedCoords.lng.toFixed(6));
      setLocationText((prev) =>
        prev.trim() ? prev : `${pickedCoords.lat.toFixed(4)}, ${pickedCoords.lng.toFixed(4)}`,
      );
    } else if (prefillFacility) {
      setHospitalName(prefillFacility.name);
      setHospitalPlaceId(prefillFacility.placeId);
      setLocationText(prefillFacility.address);
      setLatInput(prefillFacility.coords.lat.toFixed(6));
      setLngInput(prefillFacility.coords.lng.toFixed(6));
    } else {
      setHospitalName('');
      setHospitalPlaceId(null);
      setLocationText(currentLocationLabel || '');
      setLatInput(currentCoords ? currentCoords.lat.toFixed(6) : '');
      setLngInput(currentCoords ? currentCoords.lng.toFixed(6) : '');
    }
  }, [currentCoords, currentLocationLabel, defaultBloodGroup, defaultPhone, open, pickedCoords, prefillFacility]);

  if (!open) return null;

  const handlePickNearby = (placeId: string) => {
    const match = nearbyFacilities.find((f) => f.placeId === placeId);
    if (!match) return;
    setHospitalName(match.name);
    setHospitalPlaceId(match.placeId);
    setLocationText(match.address);
    setLatInput(match.coords.lat.toFixed(6));
    setLngInput(match.coords.lng.toFixed(6));
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!patientName.trim()) {
      setError('Please enter the patient name or case reference.');
      return;
    }
    if (!hospitalName.trim()) {
      setError('Please select or enter the hospital or blood bank.');
      return;
    }
    if (!contactPhone.trim()) {
      setError('Please provide a reachable phone number.');
      return;
    }

    const parsedLat = latInput.trim() ? Number(latInput) : NaN;
    const parsedLng = lngInput.trim() ? Number(lngInput) : NaN;
    const coords =
      Number.isFinite(parsedLat) && Number.isFinite(parsedLng)
        ? { lat: parsedLat, lng: parsedLng }
        : currentCoords;

    setSubmitting(true);
    try {
      await onSubmit({
        patientName: patientName.trim(),
        bloodGroup,
        unitsNeeded: Math.max(1, Math.min(50, unitsNeeded)),
        urgency,
        hospitalName: hospitalName.trim(),
        hospitalPlaceId,
        locationText: locationText.trim() || hospitalName.trim(),
        coords,
        contactPhone: contactPhone.trim(),
        notes: notes.trim(),
      });
      setPatientName('');
      setNotes('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit emergency request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <div className="fc-badge-row">
              <span className="badge-pill blood">
                <Siren size={12} /> Global Emergency Dispatch
              </span>
            </div>
            <h2 className="modal-title">Request Blood Now</h2>
          </div>
          <button type="button" className="fc-close-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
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

            {nearbyFacilities.length > 0 && (
              <div className="form-field">
                <label className="form-label" htmlFor="req-nearby-select">
                  Select Nearby Hospital / Blood Bank (optional)
                </label>
                <select
                  id="req-nearby-select"
                  className="select-field"
                  defaultValue={prefillFacility?.placeId ?? ''}
                  onChange={(e) => handlePickNearby(e.target.value)}
                >
                  <option value="">Choose from detected nearby facilities…</option>
                  {nearbyFacilities.slice(0, 25).map((f) => (
                    <option key={f.placeId} value={f.placeId}>
                      {f.name} ({f.kind === 'hospital' ? 'Hospital' : 'Blood Bank'})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="form-grid-2">
              <div className="form-field">
                <label className="form-label" htmlFor="req-patient">
                  Patient Name / Case ID *
                </label>
                <input
                  id="req-patient"
                  className="input-field"
                  placeholder="e.g. Patient #402"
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
                  placeholder="+1 / +44 / +91 ..."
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
                  max={50}
                  value={unitsNeeded}
                  onChange={(e) => setUnitsNeeded(Number(e.target.value) || 1)}
                />
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="req-urgency">
                  Emergency Level
                </label>
                <select
                  id="req-urgency"
                  className="select-field"
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as UrgencyLevel)}
                >
                  <option value="Critical">Critical (Immediate)</option>
                  <option value="Urgent">Urgent (Within 24 hrs)</option>
                  <option value="Scheduled">Normal (Scheduled)</option>
                </select>
              </div>
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="req-hospital">
                Hospital / Facility Name *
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
                Address / City / Country
              </label>
              <input
                id="req-location"
                className="input-field"
                placeholder="Full address or area"
                value={locationText}
                onChange={(e) => setLocationText(e.target.value)}
              />
            </div>

            <div className="form-grid-2">
              <div className="form-field">
                <label className="form-label" htmlFor="req-lat">
                  <MapPin size={12} style={{ verticalAlign: '-1px', marginRight: 3 }} />
                  Latitude (auto-detected)
                </label>
                <input
                  id="req-lat"
                  className="input-field"
                  placeholder="e.g. 51.5074"
                  value={latInput}
                  onChange={(e) => setLatInput(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="req-lng">
                  Longitude (auto-detected)
                </label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    id="req-lng"
                    className="input-field"
                    placeholder="e.g. -0.1278"
                    value={lngInput}
                    onChange={(e) => setLngInput(e.target.value)}
                  />
                  {onRequestMapPick && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      style={{ height: 40, flexShrink: 0 }}
                      onClick={onRequestMapPick}
                      title="Click anywhere on the map to set coordinates"
                    >
                      <MapPin size={14} />
                      Pick
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="req-notes">
                Notes (component, ward, attendant details)
              </label>
              <textarea
                id="req-notes"
                className="textarea-field"
                rows={2}
                placeholder="Whole blood, packed RBC, platelets, ward number…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <div className="disclaimer-banner">
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                When the backend &amp; PostgreSQL are connected, eligible consenting donors and
                registered blood banks nearby receive instant Socket.IO alerts.
              </span>
            </div>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              <Send size={15} />
              {submitting ? 'Dispatching…' : 'Send Emergency Request'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
