export const BLOOD_GROUPS = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'] as const;
export type BloodGroup = (typeof BLOOD_GROUPS)[number];

export const BLOODBEE_COMPONENTS = [
  'Whole Blood',
  'PRBC',
  'Platelets',
  'Plasma',
  'FFP',
  'Cryoprecipitate',
] as const;
export type BloodbeeComponent = (typeof BLOODBEE_COMPONENTS)[number];

export const BLOODBEE_REQUEST_STATUSES = [
  'Pending',
  'Under Verification',
  'Donor Found',
  'Hospital Stock Available',
  'Request Accepted',
  'Blood Arranged',
  'Completed',
  'Cancelled',
] as const;
export type BloodbeeRequestStatus = (typeof BLOODBEE_REQUEST_STATUSES)[number];

/**
 * Red blood cell (RBC) compatibility map:
 * Given a recipient blood group, lists donor blood groups that are compatible.
 */
export const COMPATIBLE_DONORS_FOR_RECIPIENT: Record<BloodGroup, BloodGroup[]> = {
  'O-': ['O-'],
  'O+': ['O-', 'O+'],
  'A-': ['O-', 'A-'],
  'A+': ['O-', 'O+', 'A-', 'A+'],
  'B-': ['O-', 'B-'],
  'B+': ['O-', 'O+', 'B-', 'B+'],
  'AB-': ['O-', 'A-', 'B-', 'AB-'],
  'AB+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
};

/**
 * Plasma / FFP / Cryoprecipitate ABO compatibility (REVERSE of red-cell compatibility!):
 * AB plasma contains neither anti-A nor anti-B antibodies (universal plasma donor).
 * O recipients can receive plasma from all ABO groups.
 * Rh compatibility for plasma/platelets must be confirmed by transfusion clinicians.
 */
export const PLASMA_COMPATIBLE_DONORS_FOR_RECIPIENT: Record<BloodGroup, BloodGroup[]> = {
  'O-': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
  'O+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
  'A-': ['A-', 'A+', 'AB-', 'AB+'],
  'A+': ['A-', 'A+', 'AB-', 'AB+'],
  'B-': ['B-', 'B+', 'AB-', 'AB+'],
  'B+': ['B-', 'B+', 'AB-', 'AB+'],
  'AB-': ['AB-', 'AB+'],
  'AB+': ['AB-', 'AB+'],
};

export function getCompatibleDonorGroups(recipientGroup: BloodGroup): BloodGroup[] {
  return COMPATIBLE_DONORS_FOR_RECIPIENT[recipientGroup] ?? [recipientGroup];
}

export function getCompatibleDonorGroupsForComponent(
  recipientGroup: BloodGroup,
  component: string,
): { groups: BloodGroup[]; ruleNote: string } {
  const norm = component.trim().toLowerCase();
  if (norm === 'plasma' || norm === 'ffp' || norm === 'fresh frozen plasma (ffp)' || norm === 'cryoprecipitate') {
    return {
      groups: PLASMA_COMPATIBLE_DONORS_FOR_RECIPIENT[recipientGroup] ?? [recipientGroup],
      ruleNote:
        'Plasma/FFP/Cryoprecipitate use reverse ABO compatibility (AB = universal plasma donor, O = universal plasma recipient). Final crossmatch must be confirmed by the hospital blood bank.',
    };
  }
  if (norm === 'platelets') {
    return {
      groups: PLASMA_COMPATIBLE_DONORS_FOR_RECIPIENT[recipientGroup] ?? [recipientGroup],
      ruleNote:
        'ABO-identical platelets are preferred; plasma-compatible alternatives are used under clinician guidance. Always confirm via hospital transfusion services.',
    };
  }
  return {
    groups: COMPATIBLE_DONORS_FOR_RECIPIENT[recipientGroup] ?? [recipientGroup],
    ruleNote:
      'Red blood cell (Whole Blood / PRBC) compatibility: O- is universal RBC donor; AB+ is universal RBC recipient. Always confirm via laboratory grouping and crossmatching.',
  };
}

export function getCompatibleRecipientGroups(
  donorGroup: BloodGroup,
  component: string = 'PRBC',
): BloodGroup[] {
  const isPlasma = ['plasma', 'ffp', 'cryoprecipitate', 'platelets'].includes(
    component.trim().toLowerCase(),
  );
  const table = isPlasma
    ? PLASMA_COMPATIBLE_DONORS_FOR_RECIPIENT
    : COMPATIBLE_DONORS_FOR_RECIPIENT;
  return BLOOD_GROUPS.filter((recipient) => table[recipient].includes(donorGroup));
}

export function generateBloodbeeCode(prefix: 'BB-REQ' | 'BB-DNR' | 'BB-ENQ'): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${datePart}-${randPart}`;
}

export function isBloodGroup(value: string): value is BloodGroup {
  return (BLOOD_GROUPS as readonly string[]).includes(value);
}

export function haversineDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
