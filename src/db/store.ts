import { createClient, SupabaseClient } from '@supabase/supabase-js';
import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { config } from '../config';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Player {
  id: string;
  username: string;
  minecraft_uuid: string | null;
  api_key: string;
  wallet_address: string | null;
  lp: number;
  division: string;
  wins: number;
  losses: number;
  stats_json: string | null;
  created_at: number;
}

export interface Match {
  id: string;
  type: string;
  mode: string;
  status: string;
  players_json: string;
  arena_config_json: string | null;
  winner: string | null;
  scores_json: string | null;
  attestation_hash: string | null;
  tx_hash: string | null;
  stake_eth: number;
  created_at: number;
  completed_at: number | null;
}

export interface AttestationRecord {
  id: string;
  match_id: string | null;
  snapshot_hash: string;
  previous_hash: string;
  signature: string;
  payload_json: string;
  created_at: number;
}

export interface WorldSnapshot {
  id: string;
  timestamp: number;
  state_hash: string;
  previous_hash: string;
  players_online: number;
  block_changes_count: number;
}

function sqliteVal(v: unknown): unknown {
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

// ---------------------------------------------------------------------------
// Backend selector
// ---------------------------------------------------------------------------

function useSupabase(): boolean {
  return !!(config.db.supabaseUrl && config.db.supabaseKey);
}

// ---------------------------------------------------------------------------
// Supabase client
// ---------------------------------------------------------------------------

let _supabase: SupabaseClient | null = null;

function supabase(): SupabaseClient {
  if (!_supabase) {
    _supabase = createClient(
      config.db.supabaseUrl!,
      config.db.supabaseKey!,
      { auth: { persistSession: false } }
    );
  }
  return _supabase;
}

// ---------------------------------------------------------------------------
// SQLite fallback (local dev)
// ---------------------------------------------------------------------------

let _sqlite: Database.Database | null = null;

function sqlite(): Database.Database {
  if (!_sqlite) {
    const dir = path.dirname(config.db.sqlitePath);
    let dbPath = config.db.sqlitePath;
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      dbPath = '/tmp/minecraft-tee.db';
      console.warn(`Cannot write to ${config.db.sqlitePath}, falling back to ${dbPath}`);
    }
    _sqlite = new Database(dbPath);
    _sqlite.pragma('journal_mode = WAL');
    _sqlite.pragma('foreign_keys = ON');
    initSqliteSchema(_sqlite);
  }
  return _sqlite;
}

function initSqliteSchema(db: Database.Database): void {
  db.exec(`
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
      created_at INTEGER NOT NULL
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
      created_at INTEGER NOT NULL,
      completed_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS attestations (
      id TEXT PRIMARY KEY,
      match_id TEXT,
      snapshot_hash TEXT NOT NULL,
      previous_hash TEXT NOT NULL,
      signature TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS world_snapshots (
      id TEXT PRIMARY KEY,
      timestamp INTEGER NOT NULL,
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
  `);
}

export function initDb(): void {
  if (useSupabase()) {
    supabase();
    console.log('Supabase database connected');
  } else {
    sqlite();
    console.log('SQLite database initialized (local dev)');
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function normPlayer(row: Record<string, unknown>): Player {
  return { ...row, lp: Number(row.lp) } as unknown as Player;
}

export function sanitizePlayer(player: Player): Omit<Player, 'api_key'> {
  const { api_key: _key, ...safe } = player;
  return safe;
}

function getDivision(lp: number): string {
  if (lp >= 500) return 'grandmaster';
  if (lp >= 300) return 'diamond';
  if (lp >= 150) return 'gold';
  if (lp >= 50) return 'silver';
  if (lp > 0) return 'bronze';
  return 'unranked';
}

// ---------------------------------------------------------------------------
// Player CRUD
// ---------------------------------------------------------------------------

export async function createPlayer(player: Omit<Player, 'lp' | 'division' | 'wins' | 'losses' | 'stats_json'>): Promise<Player> {
  if (useSupabase()) {
    const { data, error } = await supabase()
      .from('players')
      .insert({ ...player, lp: 0, division: 'unranked', wins: 0, losses: 0, stats_json: null })
      .select()
      .single();
    if (error) throw error;
    return normPlayer(data as Record<string, unknown>);
  }
  const db = sqlite();
  db.prepare(`
    INSERT INTO players (id, username, minecraft_uuid, api_key, wallet_address, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(player.id, player.username, player.minecraft_uuid, player.api_key, player.wallet_address, player.created_at);
  return (await getPlayer(player.id))!;
}

export async function getPlayer(id: string): Promise<Player | undefined> {
  if (useSupabase()) {
    const { data, error } = await supabase().from('players').select('*').eq('id', id).single();
    if (error && error.code !== 'PGRST116') throw error;
    return data ? normPlayer(data as Record<string, unknown>) : undefined;
  }
  const row = sqlite().prepare('SELECT * FROM players WHERE id = ?').get(id);
  return row ? normPlayer(row as Record<string, unknown>) : undefined;
}

export async function getPlayerByUsername(username: string): Promise<Player | undefined> {
  if (useSupabase()) {
    const { data, error } = await supabase().from('players').select('*').eq('username', username).single();
    if (error && error.code !== 'PGRST116') throw error;
    return data ? normPlayer(data as Record<string, unknown>) : undefined;
  }
  const row = sqlite().prepare('SELECT * FROM players WHERE username = ?').get(username);
  return row ? normPlayer(row as Record<string, unknown>) : undefined;
}

export async function getPlayerByApiKey(apiKey: string): Promise<Player | undefined> {
  if (useSupabase()) {
    const { data, error } = await supabase().from('players').select('*').eq('api_key', apiKey).single();
    if (error && error.code !== 'PGRST116') throw error;
    return data ? normPlayer(data as Record<string, unknown>) : undefined;
  }
  const row = sqlite().prepare('SELECT * FROM players WHERE api_key = ?').get(apiKey);
  return row ? normPlayer(row as Record<string, unknown>) : undefined;
}

const PLAYER_COLUMNS = new Set([
  'username', 'minecraft_uuid', 'wallet_address', 'lp', 'division',
  'wins', 'losses', 'stats_json',
]);

export async function updatePlayer(id: string, updates: Partial<Player>): Promise<void> {
  // Auto-update division based on LP
  if (updates.lp !== undefined) {
    updates.division = getDivision(updates.lp);
  }

  if (useSupabase()) {
    const filtered = Object.fromEntries(
      Object.entries(updates).filter(([k]) => k !== 'id' && PLAYER_COLUMNS.has(k))
    );
    if (Object.keys(filtered).length === 0) return;
    const { error } = await supabase().from('players').update(filtered).eq('id', id);
    if (error) throw error;
    return;
  }
  const fields = Object.keys(updates).filter(k => k !== 'id' && PLAYER_COLUMNS.has(k));
  if (fields.length === 0) return;
  const setClause = fields.map(f => `${f} = ?`).join(', ');
  const values = fields.map(f => sqliteVal((updates as Record<string, unknown>)[f]));
  sqlite().prepare(`UPDATE players SET ${setClause} WHERE id = ?`).run(...values, id);
}

export async function getAllPlayers(limit = 50): Promise<Player[]> {
  if (useSupabase()) {
    const { data, error } = await supabase()
      .from('players')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data || []).map(r => normPlayer(r as Record<string, unknown>));
  }
  const rows = sqlite().prepare('SELECT * FROM players ORDER BY created_at DESC LIMIT ?').all(limit);
  return rows.map(r => normPlayer(r as Record<string, unknown>));
}

export async function getLeaderboard(limit = 50): Promise<Player[]> {
  if (useSupabase()) {
    const { data, error } = await supabase()
      .from('players')
      .select('*')
      .order('lp', { ascending: false })
      .order('wins', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data || []).map(r => normPlayer(r as Record<string, unknown>));
  }
  const rows = sqlite().prepare(
    'SELECT * FROM players ORDER BY lp DESC, wins DESC LIMIT ?'
  ).all(limit);
  return rows.map(r => normPlayer(r as Record<string, unknown>));
}

// ---------------------------------------------------------------------------
// Match CRUD
// ---------------------------------------------------------------------------

export async function createMatch(match: Omit<Match, 'winner' | 'scores_json' | 'attestation_hash' | 'tx_hash' | 'completed_at'>): Promise<Match> {
  if (useSupabase()) {
    const { data, error } = await supabase()
      .from('matches')
      .insert(match)
      .select()
      .single();
    if (error) throw error;
    return data as Match;
  }
  const db = sqlite();
  db.prepare(`
    INSERT INTO matches (id, type, mode, status, players_json, arena_config_json, stake_eth, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(match.id, match.type, match.mode, match.status, match.players_json,
    match.arena_config_json, match.stake_eth, match.created_at);
  return (await getMatch(match.id))!;
}

export async function getMatch(id: string): Promise<Match | undefined> {
  if (useSupabase()) {
    const { data, error } = await supabase().from('matches').select('*').eq('id', id).single();
    if (error && error.code !== 'PGRST116') throw error;
    return data as Match | undefined;
  }
  return sqlite().prepare('SELECT * FROM matches WHERE id = ?').get(id) as Match | undefined;
}

const MATCH_COLUMNS = new Set([
  'type', 'mode', 'status', 'players_json', 'arena_config_json',
  'winner', 'scores_json', 'attestation_hash', 'tx_hash',
  'stake_eth', 'completed_at',
]);

export async function updateMatch(id: string, updates: Partial<Match>): Promise<void> {
  if (useSupabase()) {
    const filtered = Object.fromEntries(
      Object.entries(updates).filter(([k]) => k !== 'id' && MATCH_COLUMNS.has(k))
    );
    if (Object.keys(filtered).length === 0) return;
    const { error } = await supabase().from('matches').update(filtered).eq('id', id);
    if (error) throw error;
    return;
  }
  const fields = Object.keys(updates).filter(k => k !== 'id' && MATCH_COLUMNS.has(k));
  if (fields.length === 0) return;
  const setClause = fields.map(f => `${f} = ?`).join(', ');
  const values = fields.map(f => sqliteVal((updates as Record<string, unknown>)[f]));
  sqlite().prepare(`UPDATE matches SET ${setClause} WHERE id = ?`).run(...values, id);
}

export async function getOpenMatches(): Promise<Match[]> {
  if (useSupabase()) {
    const { data, error } = await supabase()
      .from('matches')
      .select('*')
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw error;
    return (data || []) as Match[];
  }
  return sqlite().prepare(
    "SELECT * FROM matches WHERE status = 'open' ORDER BY created_at DESC LIMIT 50"
  ).all() as Match[];
}

export async function getLiveMatches(limit = 20): Promise<Match[]> {
  if (useSupabase()) {
    const { data, error } = await supabase()
      .from('matches')
      .select('*')
      .in('status', ['open', 'active'])
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data || []) as Match[];
  }
  return sqlite().prepare(
    "SELECT * FROM matches WHERE status IN ('open', 'active') ORDER BY created_at DESC LIMIT ?"
  ).all(limit) as Match[];
}

export async function getRecentMatches(limit = 20): Promise<Match[]> {
  if (useSupabase()) {
    const { data, error } = await supabase()
      .from('matches')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data || []) as Match[];
  }
  return sqlite().prepare(
    'SELECT * FROM matches ORDER BY created_at DESC LIMIT ?'
  ).all(limit) as Match[];
}

// ---------------------------------------------------------------------------
// Attestation CRUD
// ---------------------------------------------------------------------------

export async function createAttestationRecord(record: AttestationRecord): Promise<void> {
  if (useSupabase()) {
    const { error } = await supabase().from('attestations').insert(record);
    if (error) throw error;
    return;
  }
  sqlite().prepare(`
    INSERT INTO attestations (id, match_id, snapshot_hash, previous_hash, signature, payload_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(record.id, record.match_id, record.snapshot_hash, record.previous_hash,
    record.signature, record.payload_json, record.created_at);
}

export async function getAttestations(limit = 50, offset = 0): Promise<AttestationRecord[]> {
  if (useSupabase()) {
    const { data, error } = await supabase()
      .from('attestations')
      .select('*')
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return (data || []) as AttestationRecord[];
  }
  return sqlite().prepare(
    'SELECT * FROM attestations ORDER BY created_at DESC LIMIT ? OFFSET ?'
  ).all(limit, offset) as AttestationRecord[];
}

export async function getAttestationById(id: string): Promise<AttestationRecord | undefined> {
  if (useSupabase()) {
    const { data, error } = await supabase().from('attestations').select('*').eq('id', id).single();
    if (error && error.code !== 'PGRST116') throw error;
    return data as AttestationRecord | undefined;
  }
  return sqlite().prepare('SELECT * FROM attestations WHERE id = ?').get(id) as AttestationRecord | undefined;
}

// ---------------------------------------------------------------------------
// World Snapshot CRUD
// ---------------------------------------------------------------------------

export async function createWorldSnapshot(snapshot: WorldSnapshot): Promise<void> {
  if (useSupabase()) {
    const { error } = await supabase().from('world_snapshots').insert(snapshot);
    if (error) throw error;
    return;
  }
  sqlite().prepare(`
    INSERT INTO world_snapshots (id, timestamp, state_hash, previous_hash, players_online, block_changes_count)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(snapshot.id, snapshot.timestamp, snapshot.state_hash, snapshot.previous_hash,
    snapshot.players_online, snapshot.block_changes_count);
}

export async function getLatestWorldSnapshot(): Promise<WorldSnapshot | undefined> {
  if (useSupabase()) {
    const { data, error } = await supabase()
      .from('world_snapshots')
      .select('*')
      .order('timestamp', { ascending: false })
      .limit(1)
      .single();
    if (error && error.code !== 'PGRST116') throw error;
    return data as WorldSnapshot | undefined;
  }
  return sqlite().prepare(
    'SELECT * FROM world_snapshots ORDER BY timestamp DESC LIMIT 1'
  ).get() as WorldSnapshot | undefined;
}

export async function getWorldSnapshots(limit = 50): Promise<WorldSnapshot[]> {
  if (useSupabase()) {
    const { data, error } = await supabase()
      .from('world_snapshots')
      .select('*')
      .order('timestamp', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data || []) as WorldSnapshot[];
  }
  return sqlite().prepare(
    'SELECT * FROM world_snapshots ORDER BY timestamp DESC LIMIT ?'
  ).all(limit) as WorldSnapshot[];
}
