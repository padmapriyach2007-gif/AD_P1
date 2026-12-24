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
  organization_name TEXT,
  address TEXT NOT NULL,
  state TEXT,
  district TEXT,
  city TEXT,
  country TEXT,
  lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  phone TEXT,
  email TEXT,
  license_number TEXT,
  operating_hours TEXT,
  is_open_verified BOOLEAN,
  data_tier TEXT NOT NULL DEFAULT 'directory_only' CHECK (data_tier IN ('verified_live','manual_updated','directory_only')),
  api_key_hash TEXT NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE blood_banks ADD COLUMN IF NOT EXISTS organization_name TEXT;
ALTER TABLE blood_banks ADD COLUMN IF NOT EXISTS state TEXT;
ALTER TABLE blood_banks ADD COLUMN IF NOT EXISTS district TEXT;
ALTER TABLE blood_banks ADD COLUMN IF NOT EXISTS license_number TEXT;
ALTER TABLE blood_banks ADD COLUMN IF NOT EXISTS operating_hours TEXT;
ALTER TABLE blood_banks ADD COLUMN IF NOT EXISTS is_open_verified BOOLEAN;
ALTER TABLE blood_banks ADD COLUMN IF NOT EXISTS data_tier TEXT NOT NULL DEFAULT 'directory_only';
ALTER TABLE blood_banks ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE blood_banks ADD COLUMN IF NOT EXISTS centre_type TEXT;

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

-- ===========================================================================
-- LifeLink 360 Extended Platform Tables (RBAC, Batches/FEFO, Campaigns, Audit)
-- ===========================================================================

CREATE TABLE IF NOT EXISTS hospitals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  city TEXT,
  country TEXT,
  lat DOUBLE PRECISION CHECK (lat IS NULL OR (lat BETWEEN -90 AND 90)),
  lng DOUBLE PRECISION CHECK (lng IS NULL OR (lng BETWEEN -180 AND 180)),
  phone TEXT,
  email TEXT,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  associated_blood_bank_id UUID REFERENCES blood_banks(id) ON DELETE SET NULL,
  inventory_verified BOOLEAN NOT NULL DEFAULT FALSE,
  source_system TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE hospitals
  ADD COLUMN IF NOT EXISTS associated_blood_bank_id UUID REFERENCES blood_banks(id) ON DELETE SET NULL;
ALTER TABLE hospitals
  ADD COLUMN IF NOT EXISTS inventory_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE hospitals
  ADD COLUMN IF NOT EXISTS source_system TEXT;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('donor','patient','blood_bank','admin')),
  account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active','suspended','pending')),
  preferred_language TEXT NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en','te','hi')),
  donor_id UUID REFERENCES donors(id) ON DELETE SET NULL,
  blood_bank_id UUID REFERENCES blood_banks(id) ON DELETE SET NULL,
  hospital_id UUID REFERENCES hospitals(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users (role, account_status);

CREATE TABLE IF NOT EXISTS blood_inventory_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  blood_bank_id UUID NOT NULL REFERENCES blood_banks(id) ON DELETE CASCADE,
  batch_code TEXT NOT NULL UNIQUE,
  blood_group TEXT NOT NULL CHECK (blood_group IN ('O+','O-','A+','A-','B+','B-','AB+','AB-')),
  component_type TEXT NOT NULL CHECK (component_type IN ('Whole Blood','PRBC','Platelets','Plasma')),
  units_available INTEGER NOT NULL CHECK (units_available >= 0),
  collection_date DATE NOT NULL,
  expiry_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','reserved','expired','transferred','depleted')),
  verified_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expiry_date >= collection_date)
);

CREATE INDEX IF NOT EXISTS idx_batches_fefo ON blood_inventory_batches (blood_group, component_type, expiry_date);
CREATE INDEX IF NOT EXISTS idx_batches_bank ON blood_inventory_batches (blood_bank_id, status);

CREATE TABLE IF NOT EXISTS donations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_id UUID NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
  blood_bank_id UUID REFERENCES blood_banks(id) ON DELETE SET NULL,
  donation_date DATE NOT NULL,
  donation_type TEXT NOT NULL DEFAULT 'Whole Blood' CHECK (donation_type IN ('Whole Blood','Platelets','Plasma','Double Red')),
  screening_status TEXT NOT NULL DEFAULT 'pending' CHECK (screening_status IN ('pending','cleared','deferred')),
  next_potential_eligibility_date DATE,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_donations_donor ON donations (donor_id, donation_date DESC);

CREATE TABLE IF NOT EXISTS donor_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES emergency_requests(id) ON DELETE CASCADE,
  donor_id UUID NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
  response_type TEXT NOT NULL CHECK (response_type IN ('coming','contact_me','not_available','maybe_later')),
  estimated_arrival_minutes INTEGER CHECK (estimated_arrival_minutes IS NULL OR (estimated_arrival_minutes BETWEEN 1 AND 360)),
  arrival_status TEXT NOT NULL DEFAULT 'pending' CHECK (arrival_status IN ('pending','en_route','arrived','cancelled')),
  donation_confirmation_status TEXT NOT NULL DEFAULT 'pending' CHECK (donation_confirmation_status IN ('pending','screened','completed','deferred')),
  message TEXT NOT NULL DEFAULT '',
  responded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (request_id, donor_id)
);

CREATE INDEX IF NOT EXISTS idx_donor_responses_req ON donor_responses (request_id, response_type);

CREATE TABLE IF NOT EXISTS campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  blood_group TEXT NOT NULL CHECK (blood_group IN ('O+','O-','A+','A-','B+','B-','AB+','AB-')),
  component_type TEXT NOT NULL DEFAULT 'Whole Blood',
  required_units INTEGER NOT NULL CHECK (required_units >= 1),
  fulfilled_units INTEGER NOT NULL DEFAULT 0 CHECK (fulfilled_units >= 0),
  hospital_name TEXT NOT NULL,
  location_text TEXT NOT NULL,
  city TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  urgency TEXT NOT NULL CHECK (urgency IN ('Critical','High','Medium','Normal')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','fulfilled','closed')),
  response_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_campaigns_status ON campaigns (status, blood_group);

CREATE TABLE IF NOT EXISTS stock_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  from_blood_bank_id UUID NOT NULL REFERENCES blood_banks(id) ON DELETE CASCADE,
  to_blood_bank_id UUID NOT NULL REFERENCES blood_banks(id) ON DELETE CASCADE,
  batch_id UUID REFERENCES blood_inventory_batches(id) ON DELETE SET NULL,
  blood_group TEXT NOT NULL CHECK (blood_group IN ('O+','O-','A+','A-','B+','B-','AB+','AB-')),
  component_type TEXT NOT NULL CHECK (component_type IN ('Whole Blood','PRBC','Platelets','Plasma')),
  units INTEGER NOT NULL CHECK (units >= 1),
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','in_transit','completed','rejected')),
  authorized_by TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS request_timeline (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES emergency_requests(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  actor_role TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_timeline_req ON request_timeline (request_id, created_at ASC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  user_role TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs (created_at DESC);

-- ===========================================================================
-- Bloodbee Complete Platform Tables (Global, Component-Specific, Enquiries)
-- ===========================================================================

CREATE TABLE IF NOT EXISTS bloodbee_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_code TEXT NOT NULL UNIQUE,
  patient_name TEXT NOT NULL,
  patient_age INTEGER CHECK (patient_age IS NULL OR (patient_age BETWEEN 0 AND 125)),
  patient_gender TEXT,
  contact_phone TEXT NOT NULL,
  alt_contact_phone TEXT,
  email TEXT,
  blood_group TEXT NOT NULL CHECK (blood_group IN ('O+','O-','A+','A-','B+','B-','AB+','AB-')),
  component_type TEXT NOT NULL CHECK (component_type IN ('Whole Blood','PRBC','Platelets','Plasma','FFP','Cryoprecipitate')),
  units_required INTEGER NOT NULL CHECK (units_required BETWEEN 1 AND 50),
  required_date DATE,
  required_time TEXT,
  emergency_level TEXT NOT NULL CHECK (emergency_level IN ('Critical Emergency','Urgent','Normal')),
  reason TEXT,
  hospital_name TEXT NOT NULL,
  hospital_address TEXT,
  admission_number TEXT,
  ward_department TEXT,
  doctor_name TEXT,
  doctor_contact TEXT,
  country TEXT,
  state TEXT,
  city TEXT,
  locality TEXT,
  lat DOUBLE PRECISION CHECK (lat IS NULL OR (lat BETWEEN -90 AND 90)),
  lng DOUBLE PRECISION CHECK (lng IS NULL OR (lng BETWEEN -180 AND 180)),
  notes TEXT NOT NULL DEFAULT '',
  document_filename TEXT,
  auth_doc_filename TEXT,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN (
    'Pending',
    'Under Verification',
    'Donor Found',
    'Hospital Stock Available',
    'Request Accepted',
    'Blood Arranged',
    'Completed',
    'Cancelled'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bloodbee_requests_status ON bloodbee_requests (status, blood_group, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bloodbee_requests_location ON bloodbee_requests (country, state, city);

CREATE TABLE IF NOT EXISTS hospital_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID REFERENCES hospitals(id) ON DELETE CASCADE,
  license_number TEXT NOT NULL,
  document_ref TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected')),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS donation_appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_id UUID REFERENCES donors(id) ON DELETE CASCADE,
  hospital_id UUID REFERENCES hospitals(id) ON DELETE SET NULL,
  blood_bank_id UUID REFERENCES blood_banks(id) ON DELETE SET NULL,
  request_id UUID REFERENCES bloodbee_requests(id) ON DELETE SET NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','confirmed','completed','cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS availability_enquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_code TEXT NOT NULL UNIQUE,
  blood_bank_id UUID REFERENCES blood_banks(id) ON DELETE SET NULL,
  facility_id TEXT,
  facility_type TEXT CHECK (facility_type IS NULL OR facility_type IN ('hospital','blood_bank')),
  request_code TEXT,
  hospital_name TEXT NOT NULL,
  requester_name TEXT NOT NULL,
  requester_phone TEXT NOT NULL,
  blood_group TEXT NOT NULL CHECK (blood_group IN ('O+','O-','A+','A-','B+','B-','AB+','AB-')),
  component_type TEXT NOT NULL,
  units_needed INTEGER NOT NULL CHECK (units_needed BETWEEN 1 AND 50),
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','responded','closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE availability_enquiries ADD COLUMN IF NOT EXISTS facility_id TEXT;
ALTER TABLE availability_enquiries ADD COLUMN IF NOT EXISTS facility_type TEXT;
ALTER TABLE availability_enquiries ADD COLUMN IF NOT EXISTS request_code TEXT;
ALTER TABLE availability_enquiries ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS request_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES bloodbee_requests(id) ON DELETE CASCADE,
  donor_id UUID REFERENCES donors(id) ON DELETE SET NULL,
  blood_bank_id UUID REFERENCES blood_banks(id) ON DELETE SET NULL,
  match_type TEXT NOT NULL CHECK (match_type IN ('donor','blood_bank','hospital')),
  distance_km DOUBLE PRECISION,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','confirmed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inventory_sync_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_name TEXT NOT NULL,
  region_query TEXT,
  records_synced INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('success','unavailable','error')),
  message TEXT NOT NULL DEFAULT '',
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sync_logs_time ON inventory_sync_logs (synced_at DESC);

-- ===========================================================================
-- Patient-Controlled Blood Request & Status History (8 Official Statuses)
-- ===========================================================================

CREATE TABLE IF NOT EXISTS patient_blood_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_code TEXT NOT NULL UNIQUE,
  patient_name TEXT NOT NULL,
  contact_phone TEXT NOT NULL,
  admitted_hospital_ward TEXT NOT NULL,
  blood_group TEXT NOT NULL CHECK (blood_group IN ('O+','O-','A+','A-','B+','B-','AB+','AB-')),
  component_type TEXT NOT NULL CHECK (component_type IN ('Whole Blood','PRBC','Platelets','Plasma','FFP','Cryoprecipitate')),
  units_required INTEGER NOT NULL CHECK (units_required BETWEEN 1 AND 50),
  emergency_level TEXT NOT NULL CHECK (emergency_level IN ('Critical Emergency','Urgent','Normal')),
  patient_lat DOUBLE PRECISION CHECK (patient_lat IS NULL OR (patient_lat BETWEEN -90 AND 90)),
  patient_lng DOUBLE PRECISION CHECK (patient_lng IS NULL OR (patient_lng BETWEEN -180 AND 180)),
  patient_location_label TEXT,
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('donor','blood_bank','hospital')),
  recipient_id TEXT NOT NULL,
  recipient_name TEXT NOT NULL,
  recipient_address TEXT,
  recipient_phone TEXT,
  status TEXT NOT NULL DEFAULT 'Request Submitted' CHECK (status IN (
    'Request Submitted',
    'Awaiting Donor / Blood Bank Confirmation',
    'Accepted',
    'Blood Reserved',
    'Ready for Collection',
    'Completed',
    'Rejected',
    'Cancelled'
  )),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pbr_status ON patient_blood_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pbr_phone ON patient_blood_requests (contact_phone);

CREATE TABLE IF NOT EXISTS patient_request_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES patient_blood_requests(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT 'patient',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pbr_hist_req ON patient_request_status_history (request_id, created_at ASC);

-- ===========================================================================
-- Automatic Real-Time Blood Inventory Synchronization Tables
-- ===========================================================================

CREATE TABLE IF NOT EXISTS inventory_sync_sources (
  source_name TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  sync_interval_minutes INTEGER NOT NULL DEFAULT 10 CHECK (sync_interval_minutes BETWEEN 1 AND 1440),
  supports_webhooks BOOLEAN NOT NULL DEFAULT FALSE,
  connection_status TEXT NOT NULL DEFAULT 'unconfigured' CHECK (connection_status IN ('connected','unconfigured','error','rate_limited')),
  last_sync_started_at TIMESTAMPTZ,
  last_successful_sync_at TIMESTAMPTZ,
  last_error TEXT,
  records_synced_total INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS synchronized_blood_inventory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_name TEXT NOT NULL,
  external_bank_id TEXT NOT NULL,
  blood_bank_id UUID REFERENCES blood_banks(id) ON DELETE SET NULL,
  bank_name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT 'Address unavailable',
  city TEXT,
  state TEXT,
  lat DOUBLE PRECISION CHECK (lat IS NULL OR (lat BETWEEN -90 AND 90)),
  lng DOUBLE PRECISION CHECK (lng IS NULL OR (lng BETWEEN -180 AND 180)),
  phone TEXT,
  blood_group TEXT NOT NULL CHECK (blood_group IN ('O+','O-','A+','A-','B+','B-','AB+','AB-')),
  component_type TEXT NOT NULL,
  available_units INTEGER CHECK (available_units IS NULL OR available_units >= 0),
  source_reported_status TEXT NOT NULL DEFAULT 'Available',
  source_updated_at TIMESTAMPTZ,
  last_synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verification_status TEXT NOT NULL DEFAULT 'Verified' CHECK (verification_status IN ('Verified','Stale','Unverified','Unavailable')),
  conflict_flag BOOLEAN NOT NULL DEFAULT FALSE,
  conflict_note TEXT,
  raw_hash TEXT NOT NULL,
  UNIQUE (source_name, external_bank_id, blood_group, component_type)
);

CREATE INDEX IF NOT EXISTS idx_sync_inv_lookup ON synchronized_blood_inventory (blood_group, component_type, verification_status);
CREATE INDEX IF NOT EXISTS idx_sync_inv_bank ON synchronized_blood_inventory (bank_name, last_synced_at DESC);

ALTER TABLE inventory_sync_logs ADD COLUMN IF NOT EXISTS updated_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inventory_sync_logs ADD COLUMN IF NOT EXISTS unchanged_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inventory_sync_logs ADD COLUMN IF NOT EXISTS conflict_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inventory_sync_logs ADD COLUMN IF NOT EXISTS duration_ms INTEGER;

-- ===========================================================================
-- Global Verified Blood Facility Registry & Verification Audit Trail
-- ===========================================================================

CREATE TABLE IF NOT EXISTS global_verified_facilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_registry_id TEXT UNIQUE,
  country_code TEXT NOT NULL DEFAULT 'IN',
  country TEXT NOT NULL DEFAULT 'India',
  state_province TEXT,
  district TEXT,
  city_town_village TEXT,
  facility_name TEXT NOT NULL,
  facility_address TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  phone TEXT,
  facility_category TEXT NOT NULL CHECK (facility_category IN (
    'Registered Blood Bank',
    'Licensed Blood Centre',
    'Verified Hospital Blood Bank',
    'Verified Blood Storage Centre',
    'Confirmed Blood-Supply Hospital',
    'Unverified Facility'
  )),
  verification_level TEXT NOT NULL DEFAULT 'UNVERIFIED' CHECK (verification_level IN (
    'LEVEL_1_BLOOD_BANK',
    'LEVEL_2_HOSPITAL_BLOOD_BANK',
    'LEVEL_3_BLOOD_STORAGE_CENTRE',
    'UNVERIFIED'
  )),
  registration_authority TEXT,
  license_number TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN (
    'verified',
    'unverified',
    'suspended',
    'expired',
    'rejected',
    'duplicate'
  )),
  verification_evidence TEXT,
  verified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  inventory_integration_status TEXT NOT NULL DEFAULT 'Inventory Not Connected',
  last_inventory_sync_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gvf_coords ON global_verified_facilities (lat, lng);
CREATE INDEX IF NOT EXISTS idx_gvf_status ON global_verified_facilities (verification_status, verification_level, country_code);

CREATE TABLE IF NOT EXISTS facility_verification_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES global_verified_facilities(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('approved','rejected','suspended','expired','flagged_duplicate','updated')),
  previous_status TEXT,
  new_status TEXT NOT NULL,
  verification_level TEXT,
  evidence_note TEXT NOT NULL DEFAULT '',
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fva_facility ON facility_verification_audit (facility_id, created_at DESC);

-- Centralized Donor Database & Historical Records Management System
ALTER TABLE donors ADD COLUMN IF NOT EXISTS donor_code TEXT UNIQUE;
ALTER TABLE donors ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE donors ADD COLUMN IF NOT EXISTS gender TEXT;
ALTER TABLE donors ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'Active' CHECK (account_status IN ('Active','Paused','Suspended'));
ALTER TABLE donors ADD COLUMN IF NOT EXISTS eligibility_status TEXT NOT NULL DEFAULT 'Medical Screening Required';
ALTER TABLE donors ADD COLUMN IF NOT EXISTS total_successful_donations INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_donors_phone_unique ON donors (phone);

ALTER TABLE donations ADD COLUMN IF NOT EXISTS blood_group TEXT;
ALTER TABLE donations ADD COLUMN IF NOT EXISTS facility_name TEXT;
ALTER TABLE donations ADD COLUMN IF NOT EXISTS donation_status TEXT NOT NULL DEFAULT 'Completed' CHECK (donation_status IN ('Scheduled','Completed','Cancelled','Rejected'));

CREATE TABLE IF NOT EXISTS donor_profile_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_id UUID NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('registration','profile_update','blood_group_change','contact_update','status_change')),
  previous_data JSONB,
  new_data JSONB NOT NULL,
  changed_fields TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_dph_donor ON donor_profile_history (donor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS donor_request_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES emergency_requests(id) ON DELETE CASCADE,
  donor_id UUID NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
  required_blood_group TEXT NOT NULL,
  request_location TEXT NOT NULL,
  request_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  donor_response TEXT NOT NULL CHECK (donor_response IN ('Accepted','Declined','No Response')),
  response_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  fulfilment_status TEXT NOT NULL DEFAULT 'Pending' CHECK (fulfilment_status IN ('Pending','Fulfilled','Cancelled')),
  UNIQUE (request_id, donor_id)
);
CREATE INDEX IF NOT EXISTS idx_drr_donor ON donor_request_responses (donor_id, response_timestamp DESC);

CREATE TABLE IF NOT EXISTS donor_eligibility_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_id UUID NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
  previous_status TEXT,
  current_status TEXT NOT NULL,
  last_donation_date DATE,
  days_since_last_donation INTEGER,
  remaining_waiting_days INTEGER NOT NULL DEFAULT 0,
  recalculated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_deh_donor ON donor_eligibility_history (donor_id, recalculated_at DESC);

CREATE TABLE IF NOT EXISTS donor_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_id UUID NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
  request_id UUID REFERENCES emergency_requests(id) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel IN ('sms','in_app','email','whatsapp')),
  message TEXT NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'sent' CHECK (delivery_status IN ('queued','sent','delivered','failed')),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_dn_donor ON donor_notifications (donor_id, sent_at DESC);
