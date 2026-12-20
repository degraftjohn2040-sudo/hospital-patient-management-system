CREATE TABLE IF NOT EXISTS patients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mrn BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  name VARCHAR(255) NOT NULL,
  age SMALLINT CHECK (age IS NULL OR age BETWEEN 0 AND 130),
  gender VARCHAR(32) NOT NULL CHECK (gender IN ('Female', 'Male', 'Other')),
  blood_type VARCHAR(3) CHECK (blood_type IS NULL OR blood_type IN ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')),
  phone VARCHAR(255),
  email VARCHAR(255),
  diagnosis VARCHAR(2000),
  status VARCHAR(32) NOT NULL DEFAULT 'Stable' CHECK (status IN ('Stable', 'Observation', 'Critical', 'Discharged')),
  room VARCHAR(255),
  doctor VARCHAR(255),
  admitted DATE,
  allergies VARCHAR(2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS patients_status_idx ON patients (status);
CREATE INDEX IF NOT EXISTS patients_created_at_idx ON patients (created_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_sub VARCHAR(255) NOT NULL,
  action VARCHAR(64) NOT NULL,
  resource_id UUID,
  request_id UUID NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_events_created_at_idx ON audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_resource_idx ON audit_events (resource_id, created_at DESC);
