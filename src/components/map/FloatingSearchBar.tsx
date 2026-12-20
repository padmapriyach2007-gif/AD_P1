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
import type { BloodFacility, PlaceSuggestion } from '../../types/bloodlink';
import { formatDistance } from '../../services/geo';
import { searchPlaces } from '../../services/osm';

interface FloatingSearchBarProps {
  query: string;
  onQueryChange: (q: string) => void;
  facilities: BloodFacility[];
  onSelectFacility: (facility: BloodFacility) => void;
  onSelectPlace: (place: PlaceSuggestion) => void;
  onUseCurrentLocation: () => void;
  isLocating: boolean;
  filtersOpen: boolean;
  onToggleFilters: () => void;
  onRequestBlood: () => void;
}

export function FloatingSearchBar({
  query,
  onQueryChange,
  facilities,
  onSelectFacility,
  onSelectPlace,
  onUseCurrentLocation,
  isLocating,
  filtersOpen,
  onToggleFilters,
  onRequestBlood,
}: FloatingSearchBarProps) {
  const [focused, setFocused] = useState(false);
  const [placeResults, setPlaceResults] = useState<PlaceSuggestion[]>([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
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

  // Debounced live Nominatim location search
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 3) {
      setPlaceResults([]);
      setSearchingPlaces(false);
      return;
    }

    const controller = new AbortController();
    setSearchingPlaces(true);
    const timer = window.setTimeout(() => {
      searchPlaces(trimmed, controller.signal)
        .then((results) => {
          if (!controller.signal.aborted) setPlaceResults(results);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearchingPlaces(false);
        });
    }, 380);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const localMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return facilities
      .filter(
        (f) =>
          f.name.toLowerCase().includes(q) ||
          (f.address && f.address.toLowerCase().includes(q)) ||
          (f.city && f.city.toLowerCase().includes(q)) ||
          f.kind.replace('_', ' ').includes(q),
      )
      .slice(0, 5);
  }, [facilities, query]);

  const showDropdown =
    focused && query.trim().length >= 2 && (localMatches.length > 0 || placeResults.length > 0 || searchingPlaces);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (localMatches.length > 0) {
      onSelectFacility(localMatches[0]);
      setFocused(false);
      return;
    }
    if (placeResults.length > 0) {
      onSelectPlace(placeResults[0]);
      setFocused(false);
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length >= 2) {
      setSearchingPlaces(true);
      searchPlaces(trimmed)
        .then((results) => {
          if (results.length > 0) {
            onSelectPlace(results[0]);
            setFocused(false);
          } else {
            setPlaceResults([]);
            setFocused(true);
          }
        })
        .finally(() => setSearchingPlaces(false));
    }
  };

  return (
    <div className="map-top-row">
      <div className="search-cluster" ref={wrapRef}>
        <form className="search-bar-shell" onSubmit={handleSubmit}>
          <Search size={18} color="#7f8ea3" style={{ flexShrink: 0 }} />
          <input
            type="text"
            className="search-input"
            placeholder="Search blood banks, hospitals or locations..."
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onFocus={() => setFocused(true)}
            aria-label="Search blood banks, hospitals or locations"
          />

          {query && (
            <button
              type="button"
              className="search-tool-btn"
              onClick={() => {
                onQueryChange('');
                setPlaceResults([]);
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
            title="Use my current location"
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

        {showDropdown && (
          <div className="search-dropdown" role="listbox">
            {localMatches.length > 0 && (
              <>
                <div className="search-group-label">Nearby mapped facilities</div>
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
                          {formatDistance(item.distanceKm)} away
                          {item.address ? ` · ${item.address}` : ''}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </>
            )}

            {searchingPlaces && placeResults.length === 0 && (
              <div className="search-result-row" style={{ color: 'var(--color-muted)', fontSize: '0.82rem' }}>
                <Loader2 size={15} className="spin" />
                Searching places via OpenStreetMap…
              </div>
            )}

            {placeResults.length > 0 && (
              <>
                <div className="search-group-label">Locations &amp; cities</div>
                {placeResults.map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    className="search-result-row"
                    onClick={() => {
                      onSelectPlace(place);
                      onQueryChange(place.shortTitle);
                      setFocused(false);
                    }}
                  >
                    <span className="search-result-icon">
                      <MapPin size={15} />
                    </span>
                    <span className="search-result-text">
                      <span className="search-result-title" style={{ display: 'block' }}>
                        {place.shortTitle}
                      </span>
                      <span className="search-result-sub" style={{ display: 'block' }}>
                        {place.subtitle || place.displayName}
                      </span>
                    </span>
                  </button>
                ))}
              </>
            )}
          </div>
        )}
      </div>

      <button
        type="button"
        className="request-blood-cta"
        onClick={onRequestBlood}
      >
        <span className="cta-pulse-dot" aria-hidden="true" />
        <Siren size={17} />
        <span>Request Blood Now</span>
      </button>
    </div>
  );
}
