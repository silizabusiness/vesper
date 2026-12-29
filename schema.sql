-- Vesper relational store.
-- Written in SQL shared by PostgreSQL and YugabyteDB YSQL:
-- no extensions, no PostgreSQL-only types. Local runs use PostgreSQL 17
-- because YugabyteDB is not installed on this machine.
DROP TABLE IF EXISTS benchmark_runs, artifacts, memory_records, decisions, access_ledger, shift_events, clinical_notes, billing_items, medications, observations, patients, demo_state CASCADE;

CREATE TABLE patients (
  patient_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  ward TEXT NOT NULL,
  admitted_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE observations (
  id BIGSERIAL PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(patient_id),
  observed_at TIMESTAMPTZ NOT NULL,
  shift TEXT NOT NULL,
  kind TEXT NOT NULL,
  value NUMERIC NOT NULL,
  unit TEXT NOT NULL,
  source_agent TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'current'
);
CREATE TABLE medications (
  id BIGSERIAL PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(patient_id),
  drug TEXT NOT NULL,
  dose TEXT NOT NULL,
  status TEXT NOT NULL
);
CREATE TABLE clinical_notes (
  id BIGSERIAL PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(patient_id),
  shift TEXT NOT NULL,
  author_role TEXT NOT NULL,
  body TEXT NOT NULL
);
CREATE TABLE billing_items (
  id BIGSERIAL PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(patient_id),
  code TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_eur NUMERIC NOT NULL
);
CREATE TABLE shift_events (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL,
  shift TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'current'
);
CREATE TABLE access_ledger (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  role TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  datapack TEXT NOT NULL,
  action TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('allowed','denied')),
  reason TEXT NOT NULL,
  conversation_id TEXT,
  memory_ids TEXT
);
CREATE TABLE decisions (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  patient_id TEXT NOT NULL,
  shift TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  role TEXT NOT NULL,
  kind TEXT NOT NULL,
  decision TEXT NOT NULL,
  evidence TEXT NOT NULL,
  rule_text TEXT NOT NULL,
  conversation_id TEXT,
  memory_id TEXT,
  observation_id BIGINT,
  status TEXT NOT NULL DEFAULT 'current'
);
CREATE TABLE memory_records (
  id BIGSERIAL PRIMARY KEY,
  memory_id TEXT,
  datapack TEXT NOT NULL,
  learned_by TEXT NOT NULL,
  role TEXT NOT NULL,
  shift TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL,
  conversation_id TEXT,
  supersedes BIGINT
);
CREATE TABLE artifacts (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  content_hash TEXT NOT NULL,
  filename TEXT NOT NULL,
  datapack TEXT NOT NULL
);
CREATE TABLE benchmark_runs (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  run_no INTEGER NOT NULL,
  mode TEXT NOT NULL,
  tokens INTEGER NOT NULL,
  latency_ms NUMERIC NOT NULL,
  payload_chars INTEGER NOT NULL
);
CREATE TABLE demo_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
