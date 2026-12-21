ALTER TABLE rooms ADD COLUMN edition_revision TEXT;

CREATE TABLE edition_refresh_track (
  scope TEXT PRIMARY KEY CHECK (scope IN ('regional', 'national')),
  completed_week TEXT,
  next_probe INTEGER NOT NULL DEFAULT 0,
  next_sweep INTEGER NOT NULL DEFAULT 0
);
INSERT INTO edition_refresh_track (scope) VALUES ('regional'), ('national');

CREATE TABLE edition_refresh_guard (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  lock_until INTEGER NOT NULL DEFAULT 0,
  resume_at INTEGER NOT NULL DEFAULT 0
);
INSERT INTO edition_refresh_guard (id) VALUES (1);

CREATE TABLE edition_refresh_jobs (
  category TEXT NOT NULL,
  slug TEXT NOT NULL,
  week TEXT NOT NULL,
  ready_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (category, slug, week)
);
CREATE INDEX edition_jobs_ready ON edition_refresh_jobs (ready_at);

CREATE TABLE edition_revisions (
  category TEXT NOT NULL,
  slug TEXT NOT NULL,
  revision TEXT NOT NULL,
  week TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  PRIMARY KEY (category, slug, revision)
);
CREATE INDEX edition_revisions_week ON edition_revisions (category, slug, week, published_at);
CREATE INDEX edition_revisions_created ON edition_revisions (published_at);

CREATE TABLE edition_latest (
  category TEXT NOT NULL,
  slug TEXT NOT NULL,
  revision TEXT,
  week TEXT NOT NULL,
  measured_digest TEXT NOT NULL,
  PRIMARY KEY (category, slug)
);
