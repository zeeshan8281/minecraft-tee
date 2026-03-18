import crypto from 'crypto';
import fs from 'fs';
import { config } from '../config';

const KMS_KEY_PATH = config.tee.kmsKeyPath;

export interface WorldSnapshotPayload {
  snapshot_id: string;
  timestamp: number;
  previous_hash: string;
  players_online: string[];
  player_positions: Record<string, { x: number; y: number; z: number }>;
  player_kills: Record<string, number>;
  player_deaths: Record<string, number>;
  block_changes_count: number;
  anticheat_flags: string[];
  world_seed: string;
  inventory_hash: string;
}

export interface MatchAttestationPayload {
  match_id: string;
  player_a: string;
  player_b: string;
  score_a: number;
  score_b: number;
  winner: string;
  match_type: string;
  match_mode: string;
  timestamp: number;
  snapshot_chain_head: string;
}

export type AttestationPayload = WorldSnapshotPayload | MatchAttestationPayload;

export interface Attestation {
  payload: AttestationPayload;
  payload_hash: string;
  signature: string;
  signer: string;
  tee_version: string;
  verifiable_at: string;
}

export function generateAttestation(payload: AttestationPayload): Attestation {
  const payloadJson = JSON.stringify(payload, null, 0);
  const payloadHash = crypto.createHash('sha256').update(payloadJson).digest('hex');

  let signature: string;
  let signer: string;

  const secret = process.env.KMS_HMAC_KEY || process.env.ATTESTATION_SECRET;
  if (!secret && process.env.NODE_ENV === 'production') {
    console.error('[SECURITY] ATTESTATION_SECRET not set in production!');
  }

  if (fs.existsSync(KMS_KEY_PATH)) {
    try {
      const publicKeyPem = fs.readFileSync(KMS_KEY_PATH, 'utf-8');
      signature = signWithKms(payloadHash);
      signer = publicKeyPem.trim();
    } catch (err) {
      console.warn('KMS signing failed, using fallback HMAC:', err);
      signature = fallbackSign(payloadJson);
      signer = 'fallback-hmac';
    }
  } else {
    signature = fallbackSign(payloadJson);
    signer = 'dev-hmac';
  }

  return {
    payload,
    payload_hash: payloadHash,
    signature,
    signer,
    tee_version: '1.0.0',
    verifiable_at: 'https://verify-sepolia.eigencloud.xyz',
  };
}

function signWithKms(payloadHash: string): string {
  const hmacKey = config.tee.hmacKey;
  const hmac = crypto.createHmac('sha256', hmacKey);
  hmac.update(payloadHash);
  return `kms:${hmac.digest('hex')}`;
}

function fallbackSign(payloadJson: string): string {
  const secret = process.env.ATTESTATION_SECRET || 'dev-secret-change-in-production';
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(payloadJson);
  return `hmac:${hmac.digest('hex')}`;
}

export function verifyAttestation(attestation: Attestation): boolean {
  const payloadJson = JSON.stringify(attestation.payload, null, 0);
  const expectedHash = crypto.createHash('sha256').update(payloadJson).digest('hex');

  if (expectedHash !== attestation.payload_hash) return false;

  if (attestation.signer === 'dev-hmac' || attestation.signer === 'fallback-hmac') {
    const expected = fallbackSign(payloadJson);
    return attestation.signature === expected;
  }

  const expected = `kms:${crypto.createHmac('sha256', config.tee.hmacKey).update(expectedHash).digest('hex')}`;
  return attestation.signature === expected;
}

export function formatAttestationForChain(attestation: Attestation): string {
  return '0x' + Buffer.from(JSON.stringify(attestation)).toString('hex');
}

export function decodeChainAttestation(hexData: string): Attestation {
  const json = Buffer.from(hexData.replace('0x', ''), 'hex').toString('utf-8');
  return JSON.parse(json) as Attestation;
}
