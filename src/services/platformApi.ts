import type { AuthUser, SupportedLanguage, UserRole } from '../types/platform';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');

async function requestJson<T>(
  path: string,
  options: RequestInit = {},
  token?: string,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function loginApi(email: string, password: string) {
  return requestJson<{ user: AuthUser; token: string }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export async function registerApi(payload: {
  fullName: string;
  email: string;
  phone?: string;
  password: string;
  role: Exclude<UserRole, 'admin'>;
  preferredLanguage: SupportedLanguage;
}) {
  return requestJson<{ user: AuthUser; token: string }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function submitDonorResponseApi(
  requestId: string,
  payload: {
    donorId: string;
    responseType: 'coming' | 'contact_me' | 'not_available' | 'maybe_later';
    estimatedArrivalMinutes?: number;
    message?: string;
  },
) {
  return requestJson(`/api/platform/requests/${requestId}/donor-response`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function pledgeCampaignApi(campaignId: string, units = 1) {
  return requestJson(`/api/platform/campaigns/${campaignId}/pledge`, {
    method: 'PATCH',
    body: JSON.stringify({ units }),
  });
}
