import { Router, Request, Response } from 'express';
import { getMatch, getOpenMatches, getLiveMatches, getRecentMatches, getPlayerByApiKey } from '../db/store';
import { createPvPMatch, joinMatch, getActiveMatchState, MatchType, MatchMode, ArenaConfig } from '../game/pvp';

const router = Router();

async function requireAuth(req: Request, res: Response) {
  const apiKey = req.headers['x-api-key'] as string;
  if (!apiKey) { res.status(401).json({ error: 'Missing x-api-key header' }); return null; }
  const player = await getPlayerByApiKey(apiKey);
  if (!player) { res.status(401).json({ error: 'Invalid API key' }); return null; }
  return player;
}

// GET /api/matches — list recent matches
router.get('/', async (req, res) => {
  const filter = req.query.filter as string;
  let matches;
  if (filter === 'open') {
    matches = await getOpenMatches();
  } else if (filter === 'live') {
    matches = await getLiveMatches();
  } else {
    matches = await getRecentMatches();
  }
  res.json({ matches, count: matches.length });
});

// GET /api/matches/:id — single match
router.get('/:id', async (req, res) => {
  const match = await getMatch(req.params.id);
  if (!match) { res.status(404).json({ error: 'Match not found' }); return; }

  const activeState = getActiveMatchState(req.params.id);

  res.json({
    ...match,
    live: activeState ? {
      elapsed_seconds: Math.floor((Date.now() - activeState.startTime) / 1000),
      kills: activeState.kills,
      deaths: activeState.deaths,
      alive: [...activeState.alive],
    } : null,
  });
});

// POST /api/matches/create — create a new PvP match
router.post('/create', async (req, res) => {
  const player = await requireAuth(req, res);
  if (!player) return;

  const {
    type = 'pvp_1v1',
    mode = 'last_man_standing',
    arena_center,
    arena_radius = 50,
    time_limit = 300,
    stake_eth = 0,
  } = req.body;

  if (!['pvp_1v1', 'pvp_2v2', 'ffa'].includes(type)) {
    res.status(400).json({ error: 'Invalid match type' }); return;
  }
  if (!['last_man_standing', 'most_kills'].includes(mode)) {
    res.status(400).json({ error: 'Invalid match mode' }); return;
  }

  const arena: ArenaConfig = {
    center: arena_center || { x: 0, y: 64, z: 0 },
    radius: Math.min(Math.max(arena_radius, 10), 200),
    time_limit_seconds: Math.min(Math.max(time_limit, 60), 1800),
  };

  const matchId = await createPvPMatch(
    player.username,
    type as MatchType,
    mode as MatchMode,
    arena,
    stake_eth
  );

  res.status(201).json({ match_id: matchId, status: 'open' });
});

// POST /api/matches/:id/join — join an existing match
router.post('/:id/join', async (req, res) => {
  const player = await requireAuth(req, res);
  if (!player) return;

  try {
    const { started } = await joinMatch(req.params.id, player.username);
    res.json({
      match_id: req.params.id,
      status: started ? 'active' : 'open',
      message: started ? 'Match started!' : 'Joined match, waiting for more players',
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to join match';
    res.status(409).json({ error: msg });
  }
});

export default router;
