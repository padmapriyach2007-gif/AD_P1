import type { BloodGroup } from '../types/bloodlink';

export const ALL_BLOOD_GROUPS: BloodGroup[] = [
  'A+',
  'A-',
  'B+',
  'B-',
  'AB+',
  'AB-',
  'O+',
  'O-',
];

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
  if (
    norm === 'plasma' ||
    norm === 'ffp' ||
    norm === 'fresh frozen plasma (ffp)' ||
    norm === 'cryoprecipitate'
  ) {
    return {
      groups: PLASMA_COMPATIBLE_DONORS_FOR_RECIPIENT[recipientGroup] ?? [recipientGroup],
      ruleNote:
        'Plasma / FFP / Cryoprecipitate follow reverse ABO rules (AB = universal plasma donor, O = universal plasma recipient). Final compatibility must be confirmed by the hospital blood bank.',
    };
  }
  if (norm === 'platelets') {
    return {
      groups: PLASMA_COMPATIBLE_DONORS_FOR_RECIPIENT[recipientGroup] ?? [recipientGroup],
      ruleNote:
        'ABO-identical platelets are preferred; plasma-compatible alternatives require clinician approval and hospital crossmatching.',
    };
  }
  return {
    groups: COMPATIBLE_DONORS_FOR_RECIPIENT[recipientGroup] ?? [recipientGroup],
    ruleNote:
      'Red cell compatibility (Whole Blood / PRBC): O- is emergency universal RBC donor; AB+ is universal RBC recipient. Always confirm via laboratory crossmatching.',
  };
}

export function getCompatibleRecipientGroups(
  donorGroup: BloodGroup,
  component: string = 'PRBC',
): BloodGroup[] {
  const isPlasma = ['plasma', 'ffp', 'fresh frozen plasma (ffp)', 'cryoprecipitate', 'platelets'].includes(
    component.trim().toLowerCase(),
  );
  const table = isPlasma
    ? PLASMA_COMPATIBLE_DONORS_FOR_RECIPIENT
    : COMPATIBLE_DONORS_FOR_RECIPIENT;
  return ALL_BLOOD_GROUPS.filter((recipient) => table[recipient].includes(donorGroup));
}

export const BLOOD_GROUP_GUIDE: Array<{
  group: BloodGroup;
  name: string;
  rhType: 'Rh-Positive' | 'Rh-Negative';
  note: string;
}> = [
  { group: 'A+', name: 'A Positive', rhType: 'Rh-Positive', note: 'Common blood type. Can receive RBCs from A+, A-, O+, O-; donates RBCs to A+ and AB+.' },
  { group: 'A-', name: 'A Negative', rhType: 'Rh-Negative', note: 'Relatively rare. Can receive RBCs only from A- and O-; donates RBCs to A+, A-, AB+, AB-.' },
  { group: 'B+', name: 'B Positive', rhType: 'Rh-Positive', note: 'Common in South Asia. Can receive RBCs from B+, B-, O+, O-; donates RBCs to B+ and AB+.' },
  { group: 'B-', name: 'B Negative', rhType: 'Rh-Negative', note: 'Rare blood type. Can receive RBCs only from B- and O-; donates RBCs to B+, B-, AB+, AB-.' },
  { group: 'AB+', name: 'AB Positive', rhType: 'Rh-Positive', note: 'Universal RBC recipient (all 8 groups). Universal plasma donor for ABO plasma compatibility.' },
  { group: 'AB-', name: 'AB Negative', rhType: 'Rh-Negative', note: 'Rarest ABO/Rh group. Can receive Rh-negative RBCs; AB plasma is universally compatible.' },
  { group: 'O+', name: 'O Positive', rhType: 'Rh-Positive', note: 'Most common blood type worldwide. High hospital demand for Whole Blood and PRBC.' },
  { group: 'O-', name: 'O Negative', rhType: 'Rh-Negative', note: 'Emergency universal red cell donor. Receives RBCs only from O-. High emergency priority.' },
];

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
