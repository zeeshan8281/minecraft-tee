import { takeWorldSnapshot } from './snapshot';
import { runAntiCheatTick } from '../anticheat/monitor';
import { checkMatchProgress, getActiveMatchIds } from './pvp';
import { rcon } from '../rcon/client';

const SNAPSHOT_INTERVAL_MS = 30_000;
const ANTICHEAT_INTERVAL_MS = 5_000;
const MATCH_CHECK_INTERVAL_MS = 2_000;

let snapshotTimer: ReturnType<typeof setInterval> | null = null;
let anticheatTimer: ReturnType<typeof setInterval> | null = null;
let matchTimer: ReturnType<typeof setInterval> | null = null;

async function snapshotTick(): Promise<void> {
  try {
    const attestation = await takeWorldSnapshot();
    if (attestation) {
      console.log(`[snapshot] Hash: ${attestation.payload_hash.slice(0, 16)}...`);
    }
  } catch (err) {
    console.error('[gameloop] snapshot tick error:', err);
  }
}

async function anticheatTick(): Promise<void> {
  try {
    const flags = await runAntiCheatTick();
    if (flags.length > 0) {
      console.warn(`[anticheat] ${flags.length} new flags:`, flags.map(f => `${f.player}:${f.type}`));
    }
  } catch (err) {
    console.error('[gameloop] anticheat tick error:', err);
  }
}

async function matchTick(): Promise<void> {
  const active = getActiveMatchIds();
  for (const matchId of active) {
    try {
      await checkMatchProgress(matchId);
    } catch (err) {
      console.error(`[gameloop] match check error for ${matchId}:`, err);
    }
  }
}

async function setupScoreboards(): Promise<void> {
  try {
    await rcon.executeCommand('scoreboard objectives add kills playerKillCount');
  } catch { /* already exists */ }
  try {
    await rcon.executeCommand('scoreboard objectives add deaths deathCount');
  } catch { /* already exists */ }
  console.log('[gameloop] Scoreboards initialized');
}

export async function startGameLoop(): Promise<void> {
  console.log('[gameloop] Starting game loop...');

  // Delay to let Minecraft fully boot and RCON stabilize
  await new Promise(resolve => setTimeout(resolve, 5000));

  // Set up scoreboards for kill/death tracking
  await setupScoreboards();

  // Take initial snapshot
  await snapshotTick();

  snapshotTimer = setInterval(snapshotTick, SNAPSHOT_INTERVAL_MS);
  anticheatTimer = setInterval(anticheatTick, ANTICHEAT_INTERVAL_MS);
  matchTimer = setInterval(matchTick, MATCH_CHECK_INTERVAL_MS);

  console.log('[gameloop] All loops active (snapshots: 30s, anticheat: 5s, matches: 2s)');
}

export function stopGameLoop(): void {
  if (snapshotTimer) clearInterval(snapshotTimer);
  if (anticheatTimer) clearInterval(anticheatTimer);
  if (matchTimer) clearInterval(matchTimer);
  console.log('[gameloop] Stopped');
}
