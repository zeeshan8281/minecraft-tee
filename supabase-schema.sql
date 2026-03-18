-- Minecraft TEE Supabase Schema

CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  minecraft_uuid TEXT,
  api_key TEXT NOT NULL UNIQUE,
  wallet_address TEXT,
  lp INTEGER DEFAULT 0,
  division TEXT DEFAULT 'unranked',
  wins INTEGER DEFAULT 0,
  losses INTEGER DEFAULT 0,
  stats_json TEXT,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'last_man_standing',
  status TEXT NOT NULL DEFAULT 'open',
  players_json TEXT NOT NULL,
  arena_config_json TEXT,
  winner TEXT,
  scores_json TEXT,
  attestation_hash TEXT,
  tx_hash TEXT,
  stake_eth REAL DEFAULT 0,
  created_at BIGINT NOT NULL,
  completed_at BIGINT
);

CREATE TABLE IF NOT EXISTS attestations (
  id TEXT PRIMARY KEY,
  match_id TEXT,
  snapshot_hash TEXT NOT NULL,
  previous_hash TEXT NOT NULL,
  signature TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS world_snapshots (
  id TEXT PRIMARY KEY,
  timestamp BIGINT NOT NULL,
  state_hash TEXT NOT NULL,
  previous_hash TEXT NOT NULL,
  players_online INTEGER DEFAULT 0,
  block_changes_count INTEGER DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(status);
CREATE INDEX IF NOT EXISTS idx_attestations_match ON attestations(match_id);
CREATE INDEX IF NOT EXISTS idx_attestations_created ON attestations(created_at);
CREATE INDEX IF NOT EXISTS idx_snapshots_timestamp ON world_snapshots(timestamp);
CREATE INDEX IF NOT EXISTS idx_players_username ON players(username);
CREATE INDEX IF NOT EXISTS idx_players_lp ON players(lp);

ALTER TABLE players DISABLE ROW LEVEL SECURITY;
ALTER TABLE matches DISABLE ROW LEVEL SECURITY;
ALTER TABLE attestations DISABLE ROW LEVEL SECURITY;
ALTER TABLE world_snapshots DISABLE ROW LEVEL SECURITY;
