export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  rcon: {
    host: process.env.RCON_HOST || '127.0.0.1',
    port: parseInt(process.env.RCON_PORT || '25575', 10),
    password: process.env.RCON_PASSWORD || 'changeme',
  },
  db: {
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseKey: process.env.SUPABASE_SERVICE_KEY,
    sqlitePath: process.env.DB_PATH || '/data/minecraft-tee.db',
  },
  tee: {
    kmsKeyPath: process.env.TEE_SIGNING_KEY_PATH || '/usr/local/bin/kms-signing-public-key.pem',
    hmacKey: process.env.KMS_HMAC_KEY || process.env.ATTESTATION_SECRET || 'dev-secret-change-in-production',
    machineType: process.env.EIGEN_MACHINE_TYPE_PUBLIC,
  },
  chain: {
    baseRpc: process.env.BASE_RPC_URL || 'https://sepolia.base.org',
    escrowAddress: process.env.ESCROW_CONTRACT_ADDRESS || '',
    teeWalletKey: process.env.TEE_WALLET_PRIVATE_KEY,
    platformFeeWallet: process.env.PLATFORM_FEE_WALLET || '',
    walletSeed: process.env.WALLET_SEED || 'minecraft-tee-v1',
  },
};
