import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, KeyRound, ShieldCheck, X } from 'lucide-react';
import {
  BLOOD_GROUPS,
  type BloodFacility,
  type BloodGroup,
  type Coordinates,
} from '../../types/bloodlink';
import { registerBloodBankApi, updateBloodBankInventoryApi } from '../../services/api';

interface BloodBankRegisterModalProps {
  open: boolean;
  prefillFacility: BloodFacility | null;
  defaultCoords: Coordinates | null;
  onClose: () => void;
  onRegistered: (message: string) => void;
}

export function BloodBankRegisterModal({
  open,
  prefillFacility,
  defaultCoords,
  onClose,
  onRegistered,
}: BloodBankRegisterModalProps) {
  const [mode, setMode] = useState<'register' | 'inventory'>('register');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issuedKey, setIssuedKey] = useState<string | null>(null);
  const [issuedBankId, setIssuedBankId] = useState<string | null>(null);

  // Inventory publish form
  const [bankIdInput, setBankIdInput] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [groupUnits, setGroupUnits] = useState<Record<BloodGroup, string>>({
    'O+': '',
    'O-': '',
    'A+': '',
    'A-': '',
    'B+': '',
    'B-': '',
    'AB+': '',
    'AB-': '',
  });

  useEffect(() => {
    if (!open) return;
    setError(null);
    setIssuedKey(null);
    if (prefillFacility) {
      setName(prefillFacility.name);
      setAddress(prefillFacility.address);
      setPhone(prefillFacility.phone || '');
      setLat(prefillFacility.coords.lat.toFixed(6));
      setLng(prefillFacility.coords.lng.toFixed(6));
      if (prefillFacility.isRegistered && prefillFacility.registeredBankId) {
        setBankIdInput(prefillFacility.registeredBankId);
        setMode('inventory');
      } else {
        setMode('register');
      }
    } else if (defaultCoords) {
      setLat(defaultCoords.lat.toFixed(6));
      setLng(defaultCoords.lng.toFixed(6));
    }
  }, [defaultCoords, open, prefillFacility]);

  if (!open) return null;

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsedLat = Number(lat);
    const parsedLng = Number(lng);
    if (!name.trim() || !address.trim() || !Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
      setError('Enter valid name, address, latitude, and longitude.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await registerBloodBankApi({
        googlePlaceId:
          prefillFacility && !prefillFacility.placeId.startsWith('registered-')
            ? prefillFacility.placeId
            : null,
        name: name.trim(),
        address: address.trim(),
        city: prefillFacility?.city ?? null,
        country: prefillFacility?.country ?? null,
        lat: parsedLat,
        lng: parsedLng,
        phone: phone.trim() || null,
        email: email.trim() || null,
      });
      setIssuedKey(res.apiKey);
      setIssuedBankId(res.bloodBank.id);
      setBankIdInput(res.bloodBank.id);
      setApiKeyInput(res.apiKey);
      onRegistered(`${res.bloodBank.name} registered successfully.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateInventory = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!bankIdInput.trim() || !apiKeyInput.trim()) {
      setError('Enter your registered Blood Bank ID and secret API key.');
      return;
    }
    const items = BLOOD_GROUPS.filter((g) => groupUnits[g].trim() !== '').map((g) => {
      const val = Math.max(0, Math.floor(Number(groupUnits[g]) || 0));
      return {
        bloodGroup: g,
        unitsAvailable: val,
        status: val > 0 ? ('verified' as const) : ('unavailable' as const),
      };
    });
    if (items.length === 0) {
      setError('Enter unit counts for at least one blood group.');
      return;
    }

    setSubmitting(true);
    try {
      await updateBloodBankInventoryApi(bankIdInput.trim(), apiKeyInput.trim(), items);
      onRegistered('Verified blood inventory updated & broadcast in real time.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Inventory update failed.');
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
              <span className="badge-pill success">
                <ShieldCheck size={12} />
                Verified Blood Bank Portal
              </span>
            </div>
            <h2 className="modal-title">
              {mode === 'register' ? 'Register Blood Bank' : 'Publish Verified Stock'}
            </h2>
          </div>
          <button type="button" className="fc-close-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className={`filter-chip ${mode === 'register' ? 'active' : ''}`}
              onClick={() => setMode('register')}
            >
              Register Facility
            </button>
            <button
              type="button"
              className={`filter-chip ${mode === 'inventory' ? 'active' : ''}`}
              onClick={() => setMode('inventory')}
            >
              Update Verified Inventory
            </button>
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

          {issuedKey && (
            <div
              style={{
                padding: 14,
                borderRadius: 12,
                background: 'var(--color-success-soft)',
                border: '1px solid rgba(13,148,104,0.28)',
                fontSize: '0.8rem',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <strong style={{ color: 'var(--color-success)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <CheckCircle2 size={15} /> Registration complete — save your secret key
              </strong>
              <div>
                Bank ID: <code>{issuedBankId}</code>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <KeyRound size={13} />
                <code style={{ wordBreak: 'break-all' }}>{issuedKey}</code>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void navigator.clipboard.writeText(issuedKey)}
                >
                  <Copy size={12} /> Copy
                </button>
              </div>
            </div>
          )}

          {mode === 'register' ? (
            <form id="bank-register-form" onSubmit={handleRegister} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="form-field">
                <label className="form-label">Blood Bank Name *</label>
                <input className="input-field" value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
              <div className="form-field">
                <label className="form-label">Full Address *</label>
                <input className="input-field" value={address} onChange={(e) => setAddress(e.target.value)} required />
              </div>
              <div className="form-grid-2">
                <div className="form-field">
                  <label className="form-label">Latitude *</label>
                  <input className="input-field" value={lat} onChange={(e) => setLat(e.target.value)} required />
                </div>
                <div className="form-field">
                  <label className="form-label">Longitude *</label>
                  <input className="input-field" value={lng} onChange={(e) => setLng(e.target.value)} required />
                </div>
              </div>
              <div className="form-grid-2">
                <div className="form-field">
                  <label className="form-label">Phone</label>
                  <input className="input-field" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div className="form-field">
                  <label className="form-label">Official Email</label>
                  <input type="email" className="input-field" value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
              </div>
            </form>
          ) : (
            <form id="bank-inventory-form" onSubmit={handleUpdateInventory} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="form-grid-2">
                <div className="form-field">
                  <label className="form-label">Blood Bank ID *</label>
                  <input className="input-field" value={bankIdInput} onChange={(e) => setBankIdInput(e.target.value)} placeholder="UUID" required />
                </div>
                <div className="form-field">
                  <label className="form-label">Secret API Key *</label>
                  <input className="input-field" type="password" value={apiKeyInput} onChange={(e) => setApiKeyInput(e.target.value)} placeholder="bl_live_..." required />
                </div>
              </div>

              <div className="form-label">Verified Available Units (leave blank to skip group)</div>
              <div className="blood-group-grid">
                {BLOOD_GROUPS.map((g) => (
                  <label key={g} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--color-primary)' }}>{g}</span>
                    <input
                      type="number"
                      min={0}
                      max={5000}
                      className="input-field"
                      style={{ padding: '7px 9px' }}
                      placeholder="0"
                      value={groupUnits[g]}
                      onChange={(e) => setGroupUnits((prev) => ({ ...prev, [g]: e.target.value }))}
                    />
                  </label>
                ))}
              </div>
            </form>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
          <button
            type="submit"
            form={mode === 'register' ? 'bank-register-form' : 'bank-inventory-form'}
            className="btn btn-primary"
            disabled={submitting}
          >
            {submitting
              ? 'Saving…'
              : mode === 'register'
                ? 'Register & Issue Key'
                : 'Publish Verified Stock'}
          </button>
        </div>
      </div>
    </div>
  );
}
