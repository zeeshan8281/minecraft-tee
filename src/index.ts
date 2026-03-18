import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'path';
import { config } from './config';
import { initDb } from './db/store';
import { rcon } from './rcon/client';
import healthRouter from './api/health';
import playersRouter from './api/players';
import matchesRouter from './api/matches';
import attestationsRouter from './api/attestations';
import leaderboardRouter from './api/leaderboard';
import { startGameLoop } from './game/gameloop';

process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// Initialize database
try { initDb(); } catch (err) {
  console.error('Failed to initialize database:', err);
  process.exit(1);
}

// API routes
app.use('/health', healthRouter);
app.use('/api/players', playersRouter);
app.use('/api/matches', matchesRouter);
app.use('/api/attestations', attestationsRouter);
app.use('/api/leaderboard', leaderboardRouter);

// Block sensitive files
app.use((req, res, next) => {
  if (/\.(ts|json|env|sh|sql|lock|yml|yaml|toml)$/i.test(req.path)) {
    return res.status(404).end();
  }
  next();
});

// Static frontend
const staticDir = path.join(__dirname, '..', 'public');
app.use(express.static(staticDir));
app.get('/', (_req, res) => res.sendFile(path.join(staticDir, 'index.html')));

const isTee = !!config.tee.machineType;
console.log(`TEE: ${isTee ? 'EigenCompute TEE' : 'DEV'}`);
console.log(`DB: ${config.db.supabaseUrl ? 'Supabase' : 'SQLite'}`);

app.listen(config.port, '0.0.0.0', async () => {
  console.log(`Minecraft TEE API on port ${config.port}`);

  // Connect to RCON
  try {
    await rcon.connect();
    console.log('RCON connected to Minecraft server');
  } catch (err) {
    console.error('RCON connection failed (Minecraft may not be running):', err);
    console.log('API will run without Minecraft — RCON commands will fail');
  }

  // Start game loop
  startGameLoop().catch(err => console.error('Game loop failed:', err));
});
