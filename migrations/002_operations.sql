CREATE TABLE IF NOT EXISTS staff (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  title VARCHAR(120) NOT NULL,
  department VARCHAR(120) NOT NULL,
  appointment_provider BOOLEAN NOT NULL DEFAULT false,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS staff_active_name_idx ON staff (active, display_name);
CREATE UNIQUE INDEX IF NOT EXISTS staff_email_lower_idx ON staff (lower(email));

CREATE TABLE IF NOT EXISTS appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL REFERENCES patients (id),
  clinician_id UUID NOT NULL REFERENCES staff (id),
  starts_at TIMESTAMPTZ NOT NULL,
  duration_minutes SMALLINT NOT NULL CHECK (duration_minutes BETWEEN 5 AND 240 AND duration_minutes % 5 = 0),
  status VARCHAR(32) NOT NULL DEFAULT 'Scheduled'
    CHECK (status IN ('Scheduled', 'Checked-in', 'Completed', 'Cancelled')),
  visit_type VARCHAR(40) NOT NULL
    CHECK (visit_type IN ('General visit', 'Follow-up', 'Consultation', 'Procedure', 'Imaging', 'Lab')),
  created_by VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS appointments_starts_at_idx ON appointments (starts_at);
CREATE INDEX IF NOT EXISTS appointments_clinician_time_idx ON appointments (clinician_id, starts_at)
  WHERE status <> 'Cancelled';
CREATE INDEX IF NOT EXISTS appointments_patient_time_idx ON appointments (patient_id, starts_at DESC);
