import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { rcon } from '../rcon/client';
import { generateAttestation, WorldSnapshotPayload, Attestation } from '../tee/attestation';
import { createWorldSnapshot, createAttestationRecord, getLatestWorldSnapshot } from '../db/store';
import { getRecentFlags } from '../anticheat/monitor';

let lastSnapshotHash = '0'.repeat(64);

export async function takeWorldSnapshot(): Promise<Attestation | null> {
  try {
    const prev = await getLatestWorldSnapshot();
    if (prev) lastSnapshotHash = prev.state_hash;

    const players = await rcon.getOnlinePlayers();
    const positions: Record<string, { x: number; y: number; z: number }> = {};

    for (const p of players) {
      const pos = await rcon.getPlayerPosition(p).catch(() => null);
      if (pos) positions[p] = pos;
    }

    // Kill/death stats via scoreboards
    const kills = await rcon.getScoreboard('kills').catch(() => ({}));
    const deaths = await rcon.getScoreboard('deaths').catch(() => ({}));

    // Inventory hash
    let inventoryData = '';
    for (const p of players) {
      const inv = await rcon.executeCommand(`data get entity ${p} Inventory`).catch(() => '[]');
      inventoryData += inv;
    }
    const inventoryHash = crypto.createHash('sha256').update(inventoryData).digest('hex');

    // World seed
    const seedResponse = await rcon.executeCommand('seed').catch(() => 'unknown');
    const seedMatch = seedResponse.match(/\[(-?\d+)\]/);
    const worldSeed = seedMatch ? seedMatch[1] : 'unknown';

    // Anti-cheat flags since last snapshot
    const recentFlags = getRecentFlags(20);
    const flagStrings = recentFlags.map(f => `${f.player}:${f.type}:${f.severity}`);

    const snapshotId = `snap_${uuidv4().replace(/-/g, '').slice(0, 12)}`;
    const now = Date.now();

    const payload: WorldSnapshotPayload = {
      snapshot_id: snapshotId,
      timestamp: now,
      previous_hash: lastSnapshotHash,
      players_online: players,
      player_positions: positions,
      player_kills: kills,
      player_deaths: deaths,
      block_changes_count: 0,
      anticheat_flags: flagStrings,
      world_seed: worldSeed,
      inventory_hash: inventoryHash,
    };

    const attestation = generateAttestation(payload);
    lastSnapshotHash = attestation.payload_hash;

    await createWorldSnapshot({
      id: snapshotId,
      timestamp: now,
      state_hash: attestation.payload_hash,
      previous_hash: payload.previous_hash,
      players_online: players.length,
      block_changes_count: 0,
    });

    await createAttestationRecord({
      id: `att_${uuidv4().replace(/-/g, '').slice(0, 12)}`,
      match_id: null,
      snapshot_hash: attestation.payload_hash,
      previous_hash: payload.previous_hash,
      signature: attestation.signature,
      payload_json: JSON.stringify(attestation),
      created_at: now,
    });

    return attestation;
  } catch (err) {
    console.error('[snapshot] Failed:', err);
    return null;
  }
}

export function getLastSnapshotHash(): string {
  return lastSnapshotHash;
}
