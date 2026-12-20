import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Crosshair,
  Droplet,
  Loader2,
  MapPin,
  Search,
  Siren,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { BloodFacility, Coordinates, PlaceSuggestion } from '../../types/bloodlink';
import { formatDistance } from '../../services/geo';
import { autocompletePlacesApi } from '../../services/api';

interface FloatingSearchBarProps {
  query: string;
  onQueryChange: (q: string) => void;
  locationBias: Coordinates | null;
  currentLocationLabel: string | null;
  facilities: BloodFacility[];
  onSelectFacility: (facility: BloodFacility) => void;
  onSelectSuggestion: (suggestion: PlaceSuggestion) => void;
  onSearchTextSubmit: (query: string) => void;
  onUseCurrentLocation: () => void;
  isLocating: boolean;
  filtersOpen: boolean;
  onToggleFilters: () => void;
  onRequestBlood: () => void;
}

export function FloatingSearchBar({
  query,
  onQueryChange,
  locationBias,
  currentLocationLabel,
  facilities,
  onSelectFacility,
  onSelectSuggestion,
  onSearchTextSubmit,
  onUseCurrentLocation,
  isLocating,
  filtersOpen,
  onToggleFilters,
  onRequestBlood,
}: FloatingSearchBarProps) {
  const [focused, setFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setFocused(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      autocompletePlacesApi(trimmed, locationBias, controller.signal)
        .then((items) => {
          if (!controller.signal.aborted) setSuggestions(items);
        })
        .catch(() => {
          if (!controller.signal.aborted) setSuggestions([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 320);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [locationBias, query]);

  const localMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return facilities
      .filter(
        (f) =>
          f.name.toLowerCase().includes(q) ||
          f.address.toLowerCase().includes(q) ||
          (f.city?.toLowerCase().includes(q) ?? false) ||
          (f.country?.toLowerCase().includes(q) ?? false),
      )
      .slice(0, 5);
  }, [facilities, query]);

  const showDropdown =
    focused &&
    query.trim().length >= 2 &&
    (localMatches.length > 0 || suggestions.length > 0 || searching);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    if (suggestions.length > 0) {
      onSelectSuggestion(suggestions[0]);
      setFocused(false);
      return;
    }
    if (localMatches.length > 0) {
      onSelectFacility(localMatches[0]);
      setFocused(false);
      return;
    }
    onSearchTextSubmit(trimmed);
    setFocused(false);
  };

  return (
    <div className="map-top-row">
      <div className="search-cluster" ref={wrapRef}>
        <form className="search-bar-shell" onSubmit={handleSubmit}>
          <Search size={18} color="#7f8ea3" style={{ flexShrink: 0 }} />
          <input
            type="text"
            className="search-input"
            placeholder="Search any city, country, hospital, or blood bank..."
            value={query}
            onChange={(e) => {
              const val = e.target.value;
              onQueryChange(val);
              if (val.trim().length < 2) {
                setSuggestions([]);
                setSearching(false);
              }
            }}
            onFocus={() => setFocused(true)}
            aria-label="Search blood banks, hospitals, cities, or countries"
          />

          {query && (
            <button
              type="button"
              className="search-tool-btn"
              onClick={() => {
                onQueryChange('');
                setSuggestions([]);
              }}
              aria-label="Clear search"
            >
              <X size={16} />
            </button>
          )}

          <button
            type="button"
            className="search-tool-btn"
            onClick={onUseCurrentLocation}
            title="Detect / refresh my GPS location"
            aria-label="Use my current location"
          >
            {isLocating ? <Loader2 size={17} className="spin" /> : <Crosshair size={17} />}
          </button>

          <button
            type="button"
            className={`search-tool-btn ${filtersOpen ? 'active' : ''}`}
            onClick={onToggleFilters}
            title="Toggle map filters"
            aria-label="Toggle map filters"
          >
            <SlidersHorizontal size={17} />
          </button>

          <button type="submit" className="search-submit-btn">
            <Search size={14} />
            <span>Search</span>
          </button>
        </form>

        {currentLocationLabel && (
          <div className="location-subtitle-pill">
            <MapPin size={12} color="#1d6fe2" />
            <span>{currentLocationLabel}</span>
          </div>
        )}

        {showDropdown && (
          <div className="search-dropdown" role="listbox">
            {localMatches.length > 0 && (
              <>
                <div className="search-group-label">Loaded nearby facilities</div>
                {localMatches.map((item) => {
                  const isBlood = item.kind !== 'hospital';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="search-result-row"
                      onClick={() => {
                        onSelectFacility(item);
                        setFocused(false);
                      }}
                    >
                      <span className={`search-result-icon ${isBlood ? 'blood' : 'hospital'}`}>
                        {isBlood ? <Droplet size={15} /> : <Building2 size={15} />}
                      </span>
                      <span className="search-result-text">
                        <span className="search-result-title" style={{ display: 'block' }}>
                          {item.name}
                        </span>
                        <span className="search-result-sub" style={{ display: 'block' }}>
                          {formatDistance(item.distanceKm)}
                          {item.durationText ? ` · ${item.durationText}` : ''} · {item.address}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </>
            )}

            {searching && suggestions.length === 0 && (
              <div className="search-result-row" style={{ color: 'var(--color-muted)', fontSize: '0.82rem' }}>
                <Loader2 size={15} className="spin" />
                Searching worldwide via Google Places…
              </div>
            )}

            {suggestions.length > 0 && (
              <>
                <div className="search-group-label">Google Places worldwide</div>
                {suggestions.map((s) => (
                  <button
                    key={s.placeId}
                    type="button"
                    className="search-result-row"
                    onClick={() => {
                      onSelectSuggestion(s);
                      onQueryChange(s.mainText);
                      setFocused(false);
                    }}
                  >
                    <span className="search-result-icon">
                      <MapPin size={15} />
                    </span>
                    <span className="search-result-text">
                      <span className="search-result-title" style={{ display: 'block' }}>
                        {s.mainText}
                      </span>
                      <span className="search-result-sub" style={{ display: 'block' }}>
                        {s.secondaryText || s.fullText}
                      </span>
                    </span>
                  </button>
                ))}
              </>
            )}
          </div>
        )}
      </div>

      <button type="button" className="request-blood-cta" onClick={onRequestBlood}>
        <span className="cta-pulse-dot" aria-hidden="true" />
        <Siren size={17} />
        <span>Request Blood Now</span>
      </button>
    </div>
  );
}
