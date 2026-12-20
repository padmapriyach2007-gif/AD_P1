-- BloodLink AI PostgreSQL Schema
-- Run via: npm run db:migrate (inside /server)
-- Note: Per Google Maps Platform policies, do NOT permanently store full Google Places
-- payloads here. Only store user/blood-bank-submitted registrations, verified inventory,
-- donor records, and emergency coordination records. A place_id reference may be stored.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS blood_banks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  google_place_id TEXT UNIQUE,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  city TEXT,
  country TEXT,
  lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  phone TEXT,
  email TEXT,
  api_key_hash TEXT NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_blood_banks_coords ON blood_banks (lat, lng);
CREATE INDEX IF NOT EXISTS idx_blood_banks_place_id ON blood_banks (google_place_id);

CREATE TABLE IF NOT EXISTS blood_inventory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  blood_bank_id UUID NOT NULL REFERENCES blood_banks(id) ON DELETE CASCADE,
  blood_group TEXT NOT NULL CHECK (blood_group IN ('O+','O-','A+','A-','B+','B-','AB+','AB-')),
  units_available INTEGER NOT NULL CHECK (units_available >= 0),
  status TEXT NOT NULL DEFAULT 'verified' CHECK (status IN ('verified','unavailable')),
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT,
  UNIQUE (blood_bank_id, blood_group)
);

CREATE INDEX IF NOT EXISTS idx_blood_inventory_group ON blood_inventory (blood_group, units_available);

CREATE TABLE IF NOT EXISTS donors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  blood_group TEXT NOT NULL CHECK (blood_group IN ('O+','O-','A+','A-','B+','B-','AB+','AB-')),
  phone TEXT NOT NULL,
  email TEXT,
  city TEXT,
  country TEXT,
  lat DOUBLE PRECISION CHECK (lat IS NULL OR (lat BETWEEN -90 AND 90)),
  lng DOUBLE PRECISION CHECK (lng IS NULL OR (lng BETWEEN -180 AND 180)),
  age INTEGER CHECK (age IS NULL OR (age BETWEEN 16 AND 80)),
  weight_kg DOUBLE PRECISION CHECK (weight_kg IS NULL OR (weight_kg BETWEEN 30 AND 250)),
  last_donation_date DATE,
  available_for_emergency BOOLEAN NOT NULL DEFAULT TRUE,
  consent_notifications BOOLEAN NOT NULL DEFAULT FALSE,
  location_sharing_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_donors_matching ON donors (blood_group, available_for_emergency, consent_notifications);
CREATE INDEX IF NOT EXISTS idx_donors_coords ON donors (lat, lng);

CREATE TABLE IF NOT EXISTS emergency_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_name TEXT NOT NULL,
  blood_group TEXT NOT NULL CHECK (blood_group IN ('O+','O-','A+','A-','B+','B-','AB+','AB-')),
  units_needed INTEGER NOT NULL CHECK (units_needed BETWEEN 1 AND 50),
  urgency TEXT NOT NULL CHECK (urgency IN ('Critical','Urgent','Scheduled')),
  hospital_name TEXT NOT NULL,
  hospital_place_id TEXT,
  location_text TEXT NOT NULL,
  city TEXT,
  country TEXT,
  lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  contact_phone TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Fulfilled','Cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_emergency_requests_status ON emergency_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_emergency_requests_coords ON emergency_requests (lat, lng);

CREATE TABLE IF NOT EXISTS request_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES emergency_requests(id) ON DELETE CASCADE,
  responder_type TEXT NOT NULL CHECK (responder_type IN ('blood_bank','donor')),
  blood_bank_id UUID REFERENCES blood_banks(id) ON DELETE SET NULL,
  donor_id UUID REFERENCES donors(id) ON DELETE SET NULL,
  responder_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('offered','accepted','declined')),
  units_offered INTEGER CHECK (units_offered IS NULL OR (units_offered BETWEEN 0 AND 50)),
  contact_phone TEXT,
  message TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_request_responses_req ON request_responses (request_id, created_at DESC);

CREATE TABLE IF NOT EXISTS emergency_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES emergency_requests(id) ON DELETE CASCADE,
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('donor','blood_bank')),
  donor_id UUID REFERENCES donors(id) ON DELETE CASCADE,
  blood_bank_id UUID REFERENCES blood_banks(id) ON DELETE CASCADE,
  distance_km DOUBLE PRECISION,
  channel TEXT NOT NULL DEFAULT 'socket',
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_request ON emergency_notifications (request_id);

CREATE TABLE IF NOT EXISTS emergency_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES emergency_requests(id) ON DELETE CASCADE,
  blood_bank_id UUID REFERENCES blood_banks(id) ON DELETE SET NULL,
  courier_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Accepted' CHECK (status IN ('Accepted','Picked Up','In Transit','Arrived')),
  origin_lat DOUBLE PRECISION NOT NULL CHECK (origin_lat BETWEEN -90 AND 90),
  origin_lng DOUBLE PRECISION NOT NULL CHECK (origin_lng BETWEEN -180 AND 180),
  dest_lat DOUBLE PRECISION NOT NULL CHECK (dest_lat BETWEEN -90 AND 90),
  dest_lng DOUBLE PRECISION NOT NULL CHECK (dest_lng BETWEEN -180 AND 180),
  current_lat DOUBLE PRECISION CHECK (current_lat IS NULL OR (current_lat BETWEEN -90 AND 90)),
  current_lng DOUBLE PRECISION CHECK (current_lng IS NULL OR (current_lng BETWEEN -180 AND 180)),
  remaining_distance_km DOUBLE PRECISION,
  eta_seconds INTEGER,
  tracking_token_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deliveries_request ON emergency_deliveries (request_id, status);
