import { v4 as uuidv4 } from 'uuid';
import { rcon } from '../rcon/client';
import {
  createMatch, getMatch, updateMatch, getPlayerByUsername, updatePlayer,
} from '../db/store';
import { generateAttestation, MatchAttestationPayload } from '../tee/attestation';
import { writeAttestationOnChain } from '../chain/base';
import { createAttestationRecord } from '../db/store';
import { getLastSnapshotHash } from './snapshot';

export type MatchType = 'pvp_1v1' | 'pvp_2v2' | 'ffa';
export type MatchMode = 'last_man_standing' | 'most_kills';

export interface ArenaConfig {
  center: { x: number; y: number; z: number };
  radius: number;
  time_limit_seconds: number;
}

interface ActiveMatch {
  matchId: string;
  type: MatchType;
  mode: MatchMode;
  arena: ArenaConfig;
  players: string[];
  startTime: number;
  kills: Record<string, number>;
  deaths: Record<string, number>;
  alive: Set<string>;
  stakeEth: number;
}

const activeMatches = new Map<string, ActiveMatch>();

const LP_WIN = 25;
const LP_LOSS = 10;

export async function createPvPMatch(
  creator: string,
  type: MatchType,
  mode: MatchMode,
  arena: ArenaConfig,
  stakeEth: number
): Promise<string> {
  const matchId = `match_${uuidv4().replace(/-/g, '').slice(0, 8)}`;

  await createMatch({
    id: matchId,
    type,
    mode,
    status: 'open',
    players_json: JSON.stringify([creator]),
    arena_config_json: JSON.stringify(arena),
    stake_eth: stakeEth,
    created_at: Date.now(),
  });

  return matchId;
}

export async function joinMatch(matchId: string, username: string): Promise<{ started: boolean }> {
  const match = await getMatch(matchId);
  if (!match || match.status !== 'open') throw new Error('Match not open');

  const players: string[] = JSON.parse(match.players_json || '[]');
  if (players.includes(username)) throw new Error('Already in match');

  players.push(username);
  await updateMatch(matchId, { players_json: JSON.stringify(players) });

  const maxPlayers = match.type === 'pvp_1v1' ? 2 : match.type === 'pvp_2v2' ? 4 : 8;
  if (players.length >= maxPlayers) {
    await startMatch(matchId, match, players);
    return { started: true };
  }

  return { started: false };
}

async function startMatch(matchId: string, match: { type: string; mode: string; arena_config_json: string | null; stake_eth: number }, players: string[]): Promise<void> {
  const arena: ArenaConfig = match.arena_config_json
    ? JSON.parse(match.arena_config_json)
    : { center: { x: 0, y: 64, z: 0 }, radius: 50, time_limit_seconds: 300 };

  // Set up arena via RCON
  for (const player of players) {
    try {
      await rcon.executeCommand(`tp ${player} ${arena.center.x} ${arena.center.y} ${arena.center.z}`);
      await rcon.executeCommand(`gamemode survival ${player}`);
      await rcon.executeCommand(`clear ${player}`);
      await rcon.executeCommand(`effect clear ${player}`);
      await rcon.executeCommand(`title ${player} title {"text":"FIGHT!","color":"red","bold":true}`);
      await rcon.executeCommand(`title ${player} subtitle {"text":"${match.mode.replace(/_/g, ' ')}","color":"gray"}`);
    } catch (err) {
      console.error(`[pvp] Failed to setup player ${player}:`, err);
    }
  }

  // Set worldborder around arena
  try {
    await rcon.executeCommand(`worldborder center ${arena.center.x} ${arena.center.z}`);
    await rcon.executeCommand(`worldborder set ${arena.radius * 2}`);
  } catch (err) {
    console.error('[pvp] Failed to set worldborder:', err);
  }

  await updateMatch(matchId, { status: 'active' });

  activeMatches.set(matchId, {
    matchId,
    type: match.type as MatchType,
    mode: match.mode as MatchMode,
    arena,
    players,
    startTime: Date.now(),
    kills: Object.fromEntries(players.map(p => [p, 0])),
    deaths: Object.fromEntries(players.map(p => [p, 0])),
    alive: new Set(players),
    stakeEth: match.stake_eth,
  });

  console.log(`[pvp] Match ${matchId} started: ${players.join(' vs ')}`);
}

export async function checkMatchProgress(matchId: string): Promise<void> {
  const state = activeMatches.get(matchId);
  if (!state) return;

  // Check time limit
  const elapsed = (Date.now() - state.startTime) / 1000;
  if (elapsed >= state.arena.time_limit_seconds) {
    await resolveMatch(matchId, 'time_limit');
    return;
  }

  // Check player status
  for (const player of [...state.alive]) {
    try {
      const health = await rcon.getPlayerHealth(player);
      if (health <= 0) {
        state.alive.delete(player);
        state.deaths[player] = (state.deaths[player] || 0) + 1;
      }
    } catch {
      // Player might have disconnected
    }
  }

  // Update kill counts from scoreboard
  try {
    const kills = await rcon.getScoreboard('kills');
    for (const player of state.players) {
      if (kills[player] !== undefined) {
        state.kills[player] = kills[player];
      }
    }
  } catch { /* scoreboard might not be set up yet */ }

  // Last man standing check
  if (state.mode === 'last_man_standing' && state.alive.size <= 1) {
    await resolveMatch(matchId, 'last_man_standing');
    return;
  }
}

async function resolveMatch(matchId: string, reason: string): Promise<void> {
  const state = activeMatches.get(matchId);
  if (!state) return;

  let winner: string | null = null;

  if (state.mode === 'last_man_standing') {
    winner = state.alive.size === 1 ? [...state.alive][0] : null;
  } else if (state.mode === 'most_kills') {
    const sorted = Object.entries(state.kills).sort((a, b) => b[1] - a[1]);
    winner = sorted.length > 0 && sorted[0][1] > 0 ? sorted[0][0] : null;
  }

  // Generate match attestation
  const attestationPayload: MatchAttestationPayload = {
    match_id: matchId,
    player_a: state.players[0] || '',
    player_b: state.players[1] || '',
    score_a: state.kills[state.players[0]] || 0,
    score_b: state.kills[state.players[1]] || 0,
    winner: winner || 'draw',
    match_type: state.type,
    match_mode: state.mode,
    timestamp: Date.now(),
    snapshot_chain_head: getLastSnapshotHash(),
  };

  const attestation = generateAttestation(attestationPayload);

  // Store attestation record
  await createAttestationRecord({
    id: `att_${uuidv4().replace(/-/g, '').slice(0, 12)}`,
    match_id: matchId,
    snapshot_hash: attestation.payload_hash,
    previous_hash: attestationPayload.snapshot_chain_head,
    signature: attestation.signature,
    payload_json: JSON.stringify(attestation),
    created_at: Date.now(),
  });

  // Write on-chain
  let txHash: string | null = null;
  if (winner) {
    const winnerPlayer = await getPlayerByUsername(winner);
    if (winnerPlayer?.wallet_address) {
      const result = await writeAttestationOnChain(matchId, winnerPlayer.wallet_address, attestation);
      txHash = result?.txHash || null;
    }
  }

  await updateMatch(matchId, {
    status: 'complete',
    winner,
    scores_json: JSON.stringify(state.kills),
    attestation_hash: attestation.payload_hash,
    tx_hash: txHash,
    completed_at: Date.now(),
  });

  // Update LP
  for (const player of state.players) {
    const dbPlayer = await getPlayerByUsername(player);
    if (!dbPlayer) continue;

    if (player === winner) {
      await updatePlayer(dbPlayer.id, {
        lp: dbPlayer.lp + LP_WIN,
        wins: dbPlayer.wins + 1,
      });
    } else {
      await updatePlayer(dbPlayer.id, {
        lp: Math.max(0, dbPlayer.lp - LP_LOSS),
        losses: dbPlayer.losses + 1,
      });
    }
  }

  // Reset arena
  for (const player of state.players) {
    try {
      await rcon.executeCommand(`title ${player} title {"text":"MATCH OVER","color":"gold"}`);
      if (winner) {
        await rcon.executeCommand(`title ${player} subtitle {"text":"Winner: ${winner}","color":"yellow"}`);
      }
      await rcon.executeCommand(`gamemode adventure ${player}`);
    } catch { /* player might have disconnected */ }
  }

  // Reset worldborder
  try {
    await rcon.executeCommand('worldborder set 60000000');
  } catch { /* best effort */ }

  activeMatches.delete(matchId);
  console.log(`[pvp] Match ${matchId} resolved: winner=${winner || 'draw'} reason=${reason}`);
}

export function getActiveMatchIds(): string[] {
  return [...activeMatches.keys()];
}

export function getActiveMatchState(matchId: string): ActiveMatch | undefined {
  return activeMatches.get(matchId);
}
