BEGIN;

CREATE TABLE IF NOT EXISTS members (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  birth_date TEXT,
  location TEXT,
  mothers_maiden_name TEXT,
  updated_at TEXT NOT NULL,
  gender TEXT CHECK (gender IN ('female', 'male', 'other')),
  vital_status TEXT CHECK (vital_status IN ('alive', 'deceased')),
  photo BYTEA,
  photo_type TEXT,
  contact_number TEXT,
  death_date TEXT,
  gothram TEXT,
  birth_order INTEGER
);

CREATE TABLE IF NOT EXISTS relationships (
  id SERIAL PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('parent', 'marriage')),
  person1_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  person2_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  marriage_date TEXT,
  adopted INTEGER NOT NULL DEFAULT 0,
  CHECK (person1_id != person2_id),
  UNIQUE (type, person1_id, person2_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  failures INTEGER NOT NULL,
  locked_until BIGINT NOT NULL
);

COMMIT;
