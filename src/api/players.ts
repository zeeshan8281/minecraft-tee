import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import crypto from 'crypto';
import { rcon } from '../rcon/client';
import { getPlayerByUsername, getAllPlayers, createPlayer, sanitizePlayer } from '../db/store';

const router = Router();

// GET /api/players — online players with positions
router.get('/', async (_req, res) => {
  try {
    const onlineNames = await rcon.getOnlinePlayers();
    const players = await Promise.all(onlineNames.map(async (name) => {
      const pos = await rcon.getPlayerPosition(name).catch(() => null);
      const dbPlayer = await getPlayerByUsername(name);
      return {
        username: name,
        minecraft_uuid: dbPlayer?.minecraft_uuid || null,
        position: pos,
        lp: dbPlayer?.lp || 0,
        division: dbPlayer?.division || 'unranked',
        online: true,
      };
    }));
    res.json({ players, count: players.length });
  } catch {
    res.json({ players: [], count: 0 });
  }
});

// GET /api/players/registered — all registered players
router.get('/registered', async (req, res) => {
  const limit = Math.min(100, parseInt(req.query.limit as string || '50', 10));
  const players = await getAllPlayers(limit);
  res.json({ players: players.map(sanitizePlayer), count: players.length });
});

// POST /api/players/register — register a new player
router.post('/register', async (req, res) => {
  const { username, minecraft_uuid, wallet_address } = req.body;

  if (!username || typeof username !== 'string' || username.length < 3 || username.length > 16) {
    res.status(400).json({ error: 'Username must be 3-16 characters' });
    return;
  }

  const existing = await getPlayerByUsername(username);
  if (existing) {
    res.status(409).json({ error: 'Username already registered' });
    return;
  }

  const playerId = `pl_${uuidv4().replace(/-/g, '').slice(0, 8)}`;
  const apiKey = `mctee_${crypto.randomBytes(24).toString('hex')}`;

  const player = await createPlayer({
    id: playerId,
    username,
    minecraft_uuid: minecraft_uuid || null,
    api_key: apiKey,
    wallet_address: wallet_address || null,
    created_at: Date.now(),
  });

  res.status(201).json({
    id: player.id,
    username: player.username,
    api_key: apiKey,
    wallet_address: player.wallet_address,
    division: player.division,
    lp: player.lp,
  });
});

export default router;
