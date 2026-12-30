CREATE TABLE IF NOT EXISTS workshop_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK(kind IN ('hr','tax','pbb','assets')),
  reference TEXT NOT NULL,
  label TEXT NOT NULL,
  event_date DATE NOT NULL,
  amount BIGINT CHECK(amount >= 0),
  state TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_by UUID NOT NULL REFERENCES users(id),
  UNIQUE(kind,reference)
);
