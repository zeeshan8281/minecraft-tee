import { rcon } from '../rcon/client';

interface PlayerState {
  position: { x: number; y: number; z: number };
  timestamp: number;
}

export interface AntiCheatFlag {
  player: string;
  type: 'speed_hack' | 'teleport' | 'fly_hack';
  details: string;
  timestamp: number;
  severity: 'low' | 'medium' | 'high';
}

const playerHistory = new Map<string, PlayerState[]>();
const flags: AntiCheatFlag[] = [];

const MAX_SPEED_BPS = 15;       // blocks per second (sprinting + speed II + margin)
const TELEPORT_THRESHOLD = 50;  // blocks between checks
const FLY_Y_THRESHOLD = 10;     // Y-axis increase per check without being near blocks

export async function runAntiCheatTick(): Promise<AntiCheatFlag[]> {
  const newFlags: AntiCheatFlag[] = [];
  const now = Date.now();

  try {
    const players = await rcon.getOnlinePlayers();

    for (const name of players) {
      const pos = await rcon.getPlayerPosition(name).catch(() => null);
      if (!pos) continue;

      const history = playerHistory.get(name) || [];
      const last = history[history.length - 1];

      if (last) {
        const dt = (now - last.timestamp) / 1000;
        if (dt > 0 && dt < 60) {
          const dx = pos.x - last.position.x;
          const dy = pos.y - last.position.y;
          const dz = pos.z - last.position.z;
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          const speed = dist / dt;
          const horizontalDist = Math.sqrt(dx * dx + dz * dz);

          if (dist > TELEPORT_THRESHOLD) {
            newFlags.push({
              player: name,
              type: 'teleport',
              details: `Moved ${dist.toFixed(1)} blocks in ${dt.toFixed(1)}s`,
              timestamp: now,
              severity: 'high',
            });
          } else if (speed > MAX_SPEED_BPS && horizontalDist > 5) {
            newFlags.push({
              player: name,
              type: 'speed_hack',
              details: `Speed: ${speed.toFixed(1)} b/s (max: ${MAX_SPEED_BPS})`,
              timestamp: now,
              severity: 'medium',
            });
          }

          // Fly detection: significant upward movement with minimal horizontal
          if (dy > FLY_Y_THRESHOLD && horizontalDist < 2) {
            newFlags.push({
              player: name,
              type: 'fly_hack',
              details: `Rose ${dy.toFixed(1)} blocks with only ${horizontalDist.toFixed(1)} horizontal`,
              timestamp: now,
              severity: 'medium',
            });
          }
        }
      }

      history.push({ position: pos, timestamp: now });
      if (history.length > 10) history.shift();
      playerHistory.set(name, history);
    }

    // Clean up disconnected players
    for (const [name] of playerHistory) {
      if (!players.includes(name)) playerHistory.delete(name);
    }

    flags.push(...newFlags);
    while (flags.length > 1000) flags.shift();
  } catch (err) {
    console.error('[anticheat] tick error:', err);
  }

  return newFlags;
}

export function getRecentFlags(limit = 50): AntiCheatFlag[] {
  return flags.slice(-limit);
}

export function getFlagsForPlayer(player: string): AntiCheatFlag[] {
  return flags.filter(f => f.player === player);
}
