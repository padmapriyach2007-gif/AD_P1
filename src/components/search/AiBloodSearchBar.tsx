import { useState, type FormEvent } from 'react';
import { Loader2, MapPin, Sparkles, X } from 'lucide-react';
import type { BloodGroup, Coordinates } from '../../types/bloodlink';
import { nlBloodSearchApi, type NlBloodSearchResponse } from '../../services/api';

const EXAMPLE_QUERIES = [
  'Find O negative blood near Apollo Hospital Hyderabad',
  'Where can I get AB positive plasma near me?',
  'Show hospitals with available platelets within 10 km',
];

interface AiBloodSearchBarProps {
  currentCoords: Coordinates | null;
  onApplySearchLocation: (
    coords: Coordinates,
    label: string,
    bloodGroup: BloodGroup | null,
    radiusKm: number,
  ) => void;
}

export function AiBloodSearchBar({
  currentCoords,
  onApplySearchLocation,
}: AiBloodSearchBarProps) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<NlBloodSearchResponse | null>(null);

  const runSearch = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await nlBloodSearchApi({
        query: trimmed,
        lat: currentCoords?.lat,
        lng: currentCoords?.lng,
      });
      setResult(res);
      if (res.resolvedLocation) {
        onApplySearchLocation(
          { lat: res.resolvedLocation.lat, lng: res.resolvedLocation.lng },
          res.resolvedLocation.label,
          res.extracted.bloodGroup,
          res.extracted.radiusKm,
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach AI blood search service.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  return (
    <div
      style={{
        background: 'rgba(255, 255, 255, 0.96)',
        border: '1px solid #fecdd3',
        borderRadius: 14,
        padding: '8px 12px',
        boxShadow: '0 8px 24px rgba(15, 23, 42, 0.1)',
        backdropFilter: 'blur(10px)',
      }}
    >
      <form
        onSubmit={handleSubmit}
        style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            fontSize: '0.74rem',
            fontWeight: 800,
            color: '#b91c1c',
            background: '#fff1f2',
            border: '1px solid #fecdd3',
            borderRadius: 999,
            padding: '4px 9px',
          }}
        >
          <Sparkles size={13} />
          AI Search
        </span>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="e.g., Find O negative blood near Apollo Hospital Hyderabad..."
          aria-label="AI Natural Language Blood and Plasma Search"
          style={{
            flex: 1,
            minWidth: 200,
            border: '1px solid #e5e7eb',
            borderRadius: 999,
            padding: '6px 12px',
            fontSize: '0.82rem',
            outline: 'none',
          }}
        />
        <button
          type="submit"
          className="btn btn-primary btn-sm"
          disabled={loading || !query.trim()}
          style={{ borderRadius: 999, padding: '6px 14px', fontSize: '0.78rem' }}
        >
          {loading ? <Loader2 size={14} className="animate-spin" /> : 'Ask AI'}
        </button>
        {(result || error) && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setResult(null);
              setError(null);
            }}
            aria-label="Clear AI search results"
            style={{ borderRadius: 999, padding: '5px 8px' }}
          >
            <X size={13} />
          </button>
        )}
      </form>

      {!result && !error && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          {EXAMPLE_QUERIES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => {
                setQuery(ex);
                void runSearch(ex);
              }}
              style={{
                border: '1px solid #ffe4e6',
                background: '#fffafb',
                color: '#881337',
                borderRadius: 999,
                padding: '2px 9px',
                fontSize: '0.7rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {ex}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div style={{ color: '#991b1b', fontSize: '0.76rem', marginTop: 6 }}>{error}</div>
      )}

      {result && (
        <div style={{ marginTop: 8, fontSize: '0.76rem', color: '#374151' }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {result.extracted.bloodGroup && (
              <span className="bl-badge blood">Blood: {result.extracted.bloodGroup}</span>
            )}
            {result.extracted.component && (
              <span className="bl-badge verified">Component: {result.extracted.component}</span>
            )}
            {result.extracted.unitsNeeded && (
              <span className="bl-badge dist">Units: {result.extracted.unitsNeeded}</span>
            )}
            <span className="bl-badge dist">Radius: {result.extracted.radiusKm} km</span>
            {result.resolvedLocation && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: '#166534', fontWeight: 600 }}>
                <MapPin size={12} /> {result.resolvedLocation.label}
              </span>
            )}
          </div>

          {result.needsClarification && result.clarificationMessage && (
            <div style={{ color: '#9a3412', marginTop: 6, fontWeight: 600 }}>
              {result.clarificationMessage}
            </div>
          )}

          {!result.needsClarification && (
            <div style={{ marginTop: 6 }}>
              <strong>{result.facilities.length}</strong> matching facility/facilities found near{' '}
              {result.resolvedLocation?.label || 'target location'}.
              {result.facilities.slice(0, 3).map((f) => (
                <div key={f.id} style={{ marginTop: 4, paddingLeft: 8, borderLeft: '2px solid #fecdd3' }}>
                  <strong>{f.name}</strong> ({f.distanceKm} km) —{' '}
                  <span style={{ fontWeight: 700 }}>{f.verificationLabel}</span>
                  {f.availableUnits !== null ? ` · ${f.availableUnits} unit(s)` : ''}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
