import { useCallback, useState } from 'react';
import type { Coordinates, GeolocationStatus } from '../types/bloodlink';

interface GeolocationState {
  status: GeolocationStatus;
  coords: Coordinates | null;
  accuracyMeters: number | null;
  errorMessage: string | null;
}

export function useGeolocation() {
  const [state, setState] = useState<GeolocationState>({
    status: 'idle',
    coords: null,
    accuracyMeters: null,
    errorMessage: null,
  });

  const requestLocation = useCallback(
    (onSuccess?: (coords: Coordinates) => void, onFailure?: (message: string) => void) => {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        const msg = 'Geolocation is not supported by your browser.';
        setState({
          status: 'unavailable',
          coords: null,
          accuracyMeters: null,
          errorMessage: msg,
        });
        onFailure?.(msg);
        return;
      }

      setState((prev) => ({ ...prev, status: 'requesting', errorMessage: null }));

      navigator.geolocation.getCurrentPosition(
        (position) => {
          const nextCoords: Coordinates = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          };
          setState({
            status: 'granted',
            coords: nextCoords,
            accuracyMeters: position.coords.accuracy ?? null,
            errorMessage: null,
          });
          onSuccess?.(nextCoords);
        },
        (err) => {
          let message = 'Unable to determine your location.';
          let status: GeolocationStatus = 'error';
          if (err.code === err.PERMISSION_DENIED) {
            status = 'denied';
            message = 'Location permission was denied. Search a city or tap the map instead.';
          } else if (err.code === err.POSITION_UNAVAILABLE) {
            message = 'Location information is currently unavailable.';
          } else if (err.code === err.TIMEOUT) {
            message = 'Location request timed out. Please try again.';
          }
          setState((prev) => ({
            ...prev,
            status,
            errorMessage: message,
          }));
          onFailure?.(message);
        },
        {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 60000,
        },
      );
    },
    [],
  );

  return {
    ...state,
    requestLocation,
  };
}
