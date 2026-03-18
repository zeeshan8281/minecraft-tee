import { Router } from 'express';
import { getLeaderboard, sanitizePlayer } from '../db/store';

const router = Router();

router.get('/', async (req, res) => {
  const limit = Math.min(100, parseInt(req.query.limit as string || '50', 10));
  const players = await getLeaderboard(limit);

  const leaderboard = players.map((p, i) => ({
    rank: i + 1,
    ...sanitizePlayer(p),
    win_rate: p.wins + p.losses > 0
      ? `${((p.wins / (p.wins + p.losses)) * 100).toFixed(1)}%`
      : '0.0%',
  }));

  res.json({ leaderboard, count: leaderboard.length });
});

export default router;
