CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  owner_hash TEXT NOT NULL,
  invite_hash TEXT UNIQUE,
  guest_hash TEXT,
  category TEXT NOT NULL,
  region TEXT NOT NULL,
  edition TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'open',
  owner_choice TEXT,
  guest_choice TEXT,
  owner_vote TEXT,
  guest_vote TEXT
);
CREATE INDEX rooms_expires_at ON rooms (expires_at);
