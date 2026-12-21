import type { BloodGroup } from '../types/bloodlink';
import type {
  InventoryBatch,
  PriorityLevel,
  StockLevel,
} from '../types/platform';

export interface EligibilitySummary {
  eligible: boolean;
  nextEligibleDate: string | null;
  daysRemaining: number;
  intervalDays: number;
  progressPercent: number;
}

export function calculateEligibility(
  lastDonationDate: string | null | undefined,
  intervalDays = 90,
): EligibilitySummary {
  if (!lastDonationDate) {
    return {
      eligible: true,
      nextEligibleDate: null,
      daysRemaining: 0,
      intervalDays,
      progressPercent: 100,
    };
  }
  const last = new Date(lastDonationDate);
  if (Number.isNaN(last.getTime())) {
    return {
      eligible: false,
      nextEligibleDate: null,
      daysRemaining: intervalDays,
      intervalDays,
      progressPercent: 0,
    };
  }
  const next = new Date(last.getTime() + intervalDays * 86400000);
  const diffDays = Math.ceil((next.getTime() - Date.now()) / 86400000);
  const daysRemaining = Math.max(0, diffDays);
  const elapsed = Math.max(0, intervalDays - daysRemaining);
  return {
    eligible: daysRemaining === 0,
    nextEligibleDate: next.toISOString().slice(0, 10),
    daysRemaining,
    intervalDays,
    progressPercent: Math.min(100, Math.round((elapsed / intervalDays) * 100)),
  };
}

export function classifyStockLevel(units: number): StockLevel {
  if (units <= 0) return 'unavailable';
  if (units <= 3) return 'critical';
  if (units <= 10) return 'low';
  return 'sufficient';
}

export function computeExpiryMeta(expiryDate: string): {
  status: 'expired' | 'expiring_48h' | 'expiring_7d' | 'fresh';
  daysLeft: number;
  label: string;
} {
  const daysLeft = Math.ceil((new Date(expiryDate).getTime() - Date.now()) / 86400000);
  if (daysLeft <= 0) return { status: 'expired', daysLeft, label: 'Expired' };
  if (daysLeft <= 2) return { status: 'expiring_48h', daysLeft, label: `${daysLeft}d left` };
  if (daysLeft <= 7) return { status: 'expiring_7d', daysLeft, label: `${daysLeft}d left` };
  return { status: 'fresh', daysLeft, label: `${daysLeft}d left` };
}

export function sortBatchesFEFO(
  batches: InventoryBatch[],
  includeExpired = false,
): InventoryBatch[] {
  const now = Date.now();
  return batches
    .filter((b) => {
      if (b.unitsAvailable <= 0 && !includeExpired) return false;
      if (includeExpired) return true;
      return new Date(b.expiryDate).getTime() > now && b.status === 'available';
    })
    .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());
}

export function computePriority(input: {
  hospitalVerified: boolean;
  urgency: 'Critical' | 'Urgent' | 'Scheduled';
  bloodGroup: BloodGroup;
  unitsRequired: number;
  availableStockUnits: number;
  acceptedDonors: number;
}): { score: number; level: PriorityLevel } {
  let score = 0;
  if (input.urgency === 'Critical') score += input.hospitalVerified ? 45 : 30;
  else if (input.urgency === 'Urgent') score += 24;
  else score += 8;

  if (['O-', 'AB-', 'B-', 'A-'].includes(input.bloodGroup)) score += 16;
  score += Math.min(18, input.unitsRequired * 4);
  if (input.availableStockUnits === 0) score += 18;
  else if (input.availableStockUnits < input.unitsRequired) score += 12;
  score -= Math.min(20, input.acceptedDonors * 6);

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const level: PriorityLevel =
    clamped >= 68 ? 'Critical' : clamped >= 45 ? 'High' : clamped >= 25 ? 'Medium' : 'Normal';
  return { score: clamped, level };
}

export function computeRedistributionSuggestions(batches: InventoryBatch[]) {
  const usable = sortBatchesFEFO(batches, false);
  const byGroupComp = new Map<string, Map<string, { name: string; units: number }>>();

  for (const b of usable) {
    const key = `${b.bloodGroup}|${b.componentType}`;
    const map = byGroupComp.get(key) ?? new Map<string, { name: string; units: number }>();
    const prev = map.get(b.bloodBankId) ?? { name: b.bloodBankName, units: 0 };
    map.set(b.bloodBankId, { name: b.bloodBankName, units: prev.units + b.unitsAvailable });
    byGroupComp.set(key, map);
  }

  const out: Array<{
    fromBankId: string;
    fromBankName: string;
    toBankId: string;
    toBankName: string;
    bloodGroup: BloodGroup;
    componentType: InventoryBatch['componentType'];
    units: number;
    reason: string;
  }> = [];

  for (const [key, map] of byGroupComp.entries()) {
    const [bloodGroup, componentType] = key.split('|') as [
      BloodGroup,
      InventoryBatch['componentType'],
    ];
    const sorted = Array.from(map.entries()).sort((a, b) => b[1].units - a[1].units);
    if (sorted.length < 2) continue;
    const [fromId, from] = sorted[0];
    const [toId, to] = sorted[sorted.length - 1];
    if (from.units >= 12 && to.units <= 3) {
      const qty = Math.min(5, Math.floor((from.units - to.units) / 2));
      if (qty >= 2) {
        out.push({
          fromBankId: fromId,
          fromBankName: from.name,
          toBankId: toId,
          toBankName: to.name,
          bloodGroup,
          componentType,
          units: qty,
          reason: `Rebalance surplus (${from.units}u) toward critical shortage (${to.units}u). Verify cold-chain & cross-match.`,
        });
      }
    }
  }
  return out;
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  एक: 1,
  दो: 2,
  तीन: 3,
  ఒక: 1,
  రెండు: 2,
  మూడు: 3,
};

export function parseVoiceEmergencyTranscript(transcript: string): {
  bloodGroup: BloodGroup | null;
  units: number | null;
  hospitalName: string | null;
  urgency: 'Critical' | 'Urgent' | 'Scheduled';
} {
  const clean = transcript.trim();
  const lower = clean.toLowerCase();

  let bloodGroup: BloodGroup | null = null;
  const bgMatch = lower.match(/\b(ab|a|b|o)\s*(positive|negative|\+|-|pos|neg|పాజిటివ్|నెగటివ్|पॉजिटिव|नेगेटिव)\b/i);
  if (bgMatch) {
    const abo = bgMatch[1].toUpperCase();
    const rhRaw = bgMatch[2].toLowerCase();
    const isNeg =
      rhRaw === '-' ||
      rhRaw === 'negative' ||
      rhRaw === 'neg' ||
      rhRaw === 'నెగటివ్' ||
      rhRaw === 'नेगेटिव';
    bloodGroup = `${abo}${isNeg ? '-' : '+'}` as BloodGroup;
  }

  let units: number | null = null;
  const digitMatch = lower.match(/\b(\d{1,2})\s*(?:unit|units|bag|bags|యూనిట్|యూనిట్లు|यूनिट)?\b/);
  if (digitMatch) {
    units = Math.min(20, Math.max(1, Number.parseInt(digitMatch[1], 10)));
  } else {
    for (const [word, val] of Object.entries(WORD_NUMBERS)) {
      if (lower.includes(word)) {
        units = val;
        break;
      }
    }
  }

  let hospitalName: string | null = null;
  const atMatch = clean.match(/\b(?:at|in|near|to)\s+([A-Za-z0-9\s.'&-]{3,48}?)(?:[.!?,]|$)/i);
  if (atMatch) {
    hospitalName = atMatch[1].trim();
  }

  const urgency: 'Critical' | 'Urgent' | 'Scheduled' =
    /\b(critical|emergency|immediately|asap|urgent|stat|అత్యవసర|आपातकालीन)\b/i.test(clean)
      ? 'Critical'
      : /\b(today|soon|evening|urgent)\b/i.test(clean)
        ? 'Urgent'
        : 'Urgent';

  return { bloodGroup, units, hospitalName, urgency };
}
