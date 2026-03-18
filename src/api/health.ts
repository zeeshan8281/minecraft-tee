import { Router } from 'express';
import { rcon } from '../rcon/client';
import { config } from '../config';

const router = Router();

router.get('/', async (_req, res) => {
  let playerCount = 0;
  let serverOnline = false;

  try {
    const players = await rcon.getOnlinePlayers();
    playerCount = players.length;
    serverOnline = true;
  } catch { /* server might be restarting */ }

  res.json({
    status: 'ok',
    service: 'minecraft-tee',
    version: '1.0.0',
    timestamp: Date.now(),
    tee: config.tee.machineType ? 'active' : 'dev',
    db: config.db.supabaseUrl ? 'supabase' : 'sqlite',
    minecraft: {
      online: serverOnline,
      players: playerCount,
      port: 25565,
    },
  });
});

export default router;
