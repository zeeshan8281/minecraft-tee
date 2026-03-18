import net from 'net';
import { config } from '../config';

// RCON packet types (https://wiki.vg/RCON)
const SERVERDATA_AUTH = 3;
const SERVERDATA_AUTH_RESPONSE = 2;
const SERVERDATA_EXECCOMMAND = 2;
const SERVERDATA_RESPONSE_VALUE = 0;

interface PendingRequest {
  resolve: (value: string) => void;
  reject: (reason: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

class RconClient {
  private socket: net.Socket | null = null;
  private requestId = 0;
  private authenticated = false;
  private pending = new Map<number, PendingRequest>();
  private buffer = Buffer.alloc(0);
  private connectPromise: Promise<void> | null = null;

  async connect(): Promise<void> {
    if (this.connectPromise) return this.connectPromise;

    this.connectPromise = new Promise((resolve, reject) => {
      this.socket = new net.Socket();

      this.socket.on('data', (data) => this.onData(data));
      this.socket.on('error', (err) => {
        console.error('[RCON] Socket error:', err.message);
        this.cleanup();
        reject(err);
      });
      this.socket.on('close', () => {
        this.cleanup();
      });

      this.socket.connect(config.rcon.port, config.rcon.host, () => {
        // Authenticate
        const authId = this.nextId();
        const packet = this.encode(authId, SERVERDATA_AUTH, config.rcon.password);

        const authTimeout = setTimeout(() => {
          reject(new Error('RCON auth timeout'));
        }, 10000);

        this.pending.set(authId, {
          resolve: () => {
            clearTimeout(authTimeout);
            this.authenticated = true;
            console.log('[RCON] Authenticated');
            resolve();
          },
          reject: (err) => {
            clearTimeout(authTimeout);
            reject(err);
          },
          timeout: authTimeout,
        });

        this.socket!.write(packet);
      });
    });

    return this.connectPromise;
  }

  async send(command: string): Promise<string> {
    if (!this.authenticated || !this.socket) {
      await this.connect();
    }

    return new Promise((resolve, reject) => {
      const id = this.nextId();
      const packet = this.encode(id, SERVERDATA_EXECCOMMAND, command);

      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RCON command timeout: ${command}`));
      }, 15000);

      this.pending.set(id, { resolve, reject, timeout });
      this.socket!.write(packet);
    });
  }

  async disconnect(): Promise<void> {
    if (this.socket) {
      this.socket.destroy();
      this.cleanup();
    }
  }

  // --- Helper methods for Minecraft commands ---

  async getOnlinePlayers(): Promise<string[]> {
    const response = await this.send('list');
    // Response format: "There are X of a max of Y players online: player1, player2"
    const match = response.match(/players online:\s*(.*)/);
    if (!match || !match[1] || match[1].trim() === '') return [];
    return match[1].split(',').map(s => s.trim()).filter(Boolean);
  }

  async getPlayerPosition(name: string): Promise<{ x: number; y: number; z: number }> {
    const response = await this.send(`data get entity ${name} Pos`);
    // Response: "Player has the following entity data: [x, y, z]"
    const match = response.match(/\[(-?[\d.]+)d,\s*(-?[\d.]+)d,\s*(-?[\d.]+)d\]/);
    if (!match) throw new Error(`Could not parse position for ${name}: ${response}`);
    return {
      x: parseFloat(match[1]),
      y: parseFloat(match[2]),
      z: parseFloat(match[3]),
    };
  }

  async getPlayerHealth(name: string): Promise<number> {
    const response = await this.send(`data get entity ${name} Health`);
    // Response: "Player has the following entity data: 20.0f"
    const match = response.match(/([\d.]+)f/);
    return match ? parseFloat(match[1]) : 0;
  }

  async getScoreboard(objective: string): Promise<Record<string, number>> {
    const response = await this.send(`scoreboard players list`);
    const scores: Record<string, number> = {};
    // Parse individual player scores
    const players = await this.getOnlinePlayers();
    for (const player of players) {
      try {
        const scoreResp = await this.send(`scoreboard players get ${player} ${objective}`);
        const match = scoreResp.match(/has (\d+)/);
        if (match) scores[player] = parseInt(match[1], 10);
      } catch {
        // Player may not have a score yet
      }
    }
    return scores;
  }

  async executeCommand(cmd: string): Promise<string> {
    return this.send(cmd);
  }

  // --- Protocol implementation ---

  private nextId(): number {
    return ++this.requestId;
  }

  private encode(requestId: number, type: number, payload: string): Buffer {
    const payloadBuf = Buffer.from(payload, 'utf-8');
    const length = 4 + 4 + payloadBuf.length + 2; // requestId + type + body + 2 null bytes
    const buf = Buffer.alloc(4 + length);
    buf.writeInt32LE(length, 0);
    buf.writeInt32LE(requestId, 4);
    buf.writeInt32LE(type, 8);
    payloadBuf.copy(buf, 12);
    buf.writeUInt8(0, 12 + payloadBuf.length);
    buf.writeUInt8(0, 13 + payloadBuf.length);
    return buf;
  }

  private onData(data: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, data]);

    while (this.buffer.length >= 4) {
      const length = this.buffer.readInt32LE(0);
      const totalLength = 4 + length;

      if (this.buffer.length < totalLength) break; // Wait for more data

      const requestId = this.buffer.readInt32LE(4);
      const _type = this.buffer.readInt32LE(8);
      const payload = this.buffer.subarray(12, 12 + length - 10).toString('utf-8');

      this.buffer = this.buffer.subarray(totalLength);

      // Auth response: requestId -1 means auth failed
      if (requestId === -1) {
        // Find the auth pending request (first one)
        for (const [id, req] of this.pending) {
          clearTimeout(req.timeout);
          req.reject(new Error('RCON authentication failed — bad password'));
          this.pending.delete(id);
          break;
        }
        return;
      }

      const pending = this.pending.get(requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        pending.resolve(payload);
        this.pending.delete(requestId);
      }
    }
  }

  private cleanup(): void {
    this.authenticated = false;
    this.connectPromise = null;
    this.socket = null;
    for (const [id, req] of this.pending) {
      clearTimeout(req.timeout);
      req.reject(new Error('RCON connection closed'));
      this.pending.delete(id);
    }
    this.buffer = Buffer.alloc(0);
  }
}

// Singleton RCON client
export const rcon = new RconClient();
