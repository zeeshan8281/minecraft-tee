import { Router } from 'express';
import { getAttestations, getAttestationById } from '../db/store';
import { verifyAttestation, Attestation } from '../tee/attestation';

const router = Router();

// GET /api/attestations — paginated history
router.get('/', async (req, res) => {
  const limit = Math.min(100, parseInt(req.query.limit as string || '50', 10));
  const offset = parseInt(req.query.offset as string || '0', 10);
  const attestations = await getAttestations(limit, offset);
  res.json({ attestations, count: attestations.length, offset });
});

// GET /api/attestations/:id — specific attestation with verification
router.get('/:id', async (req, res) => {
  const record = await getAttestationById(req.params.id);
  if (!record) { res.status(404).json({ error: 'Attestation not found' }); return; }

  let attestation: Attestation | null = null;
  let isValid = false;
  try {
    attestation = JSON.parse(record.payload_json);
    if (attestation) isValid = verifyAttestation(attestation);
  } catch { /* parse error */ }

  res.json({
    id: record.id,
    verified: isValid,
    attestation,
    tee_verification: {
      verifiable_at: 'https://verify-sepolia.eigencloud.xyz',
      payload_hash: attestation?.payload_hash,
      signer: attestation?.signer,
    },
  });
});

export default router;
