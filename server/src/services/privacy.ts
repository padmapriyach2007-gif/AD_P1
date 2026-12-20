/**
 * Coarsens a donor's exact GPS coordinates into an approximate ~1.1–1.5 km zone
 * so public maps NEVER expose a donor's precise home or street address.
 */
export function coarsenDonorCoords(coords: { lat: number; lng: number }): {
  lat: number;
  lng: number;
  approxRadiusMeters: number;
} {
  // Round to 0.015 deg (~1.6 km latitude grid) for strict public privacy.
  const grid = 0.015;
  return {
    lat: Math.round(coords.lat / grid) * grid,
    lng: Math.round(coords.lng / grid) * grid,
    approxRadiusMeters: 1200,
  };
}

export const DELIVERY_STATUSES = ['Accepted', 'Picked Up', 'In Transit', 'Arrived'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export function isValidDeliveryTransition(current: DeliveryStatus, next: DeliveryStatus): boolean {
  const order: Record<DeliveryStatus, number> = {
    Accepted: 0,
    'Picked Up': 1,
    'In Transit': 2,
    Arrived: 3,
  };
  return order[next] >= order[current];
}
