import { ethers } from 'ethers';
import { config } from '../config';
import type { Attestation } from '../tee/attestation';

const ESCROW_ABI = [
  'function lockStake(bytes32 matchId, address player) external payable',
  'function resolveMatch(bytes32 matchId, address winner, bytes calldata attestation, bytes calldata signature) external',
  'function getMatch(bytes32 matchId) external view returns (address playerA, address playerB, uint256 stakeA, uint256 stakeB, bool resolved)',
  'event MatchResolved(bytes32 indexed matchId, address indexed winner, uint256 payout)',
  'event StakeLocked(bytes32 indexed matchId, address indexed player, uint256 amount)',
];

function toBytes32(matchId: string): string {
  return ethers.id(matchId);
}

function getProvider(): ethers.JsonRpcProvider {
  return new ethers.JsonRpcProvider(config.chain.baseRpc);
}

function getTEESigner(): ethers.Wallet {
  if (!config.chain.teeWalletKey) throw new Error('TEE_WALLET_PRIVATE_KEY not set');
  return new ethers.Wallet(config.chain.teeWalletKey, getProvider());
}

function getEscrowContract(signerOrProvider?: ethers.Signer | ethers.Provider): ethers.Contract {
  if (!config.chain.escrowAddress) throw new Error('ESCROW_CONTRACT_ADDRESS not set');
  return new ethers.Contract(config.chain.escrowAddress, ESCROW_ABI, signerOrProvider || getProvider());
}

export interface ChainMatchState {
  playerA: string;
  playerB: string;
  stakeA: bigint;
  stakeB: bigint;
  resolved: boolean;
}

export async function getWalletBalance(walletAddress: string): Promise<bigint> {
  return getProvider().getBalance(walletAddress);
}

export async function getOnChainMatchState(matchId: string): Promise<ChainMatchState | null> {
  try {
    const contract = getEscrowContract();
    const result = await contract.getMatch(toBytes32(matchId));
    return {
      playerA: result[0],
      playerB: result[1],
      stakeA: result[2],
      stakeB: result[3],
      resolved: result[4],
    };
  } catch (err) {
    console.error('Failed to get on-chain match state:', err);
    return null;
  }
}

export async function lockStakeOnChain(
  matchId: string,
  playerId: string,
  stakeEth: number
): Promise<string | null> {
  if (!config.chain.escrowAddress) {
    console.warn('ESCROW_CONTRACT_ADDRESS not set — skipping lockStake');
    return null;
  }

  try {
    const provider = getProvider();
    const { privateKey, address } = derivePlayerWallet(playerId);
    const playerSigner = new ethers.Wallet(privateKey, provider);
    const stakeWei = ethers.parseEther(stakeEth.toString());

    const balance = await provider.getBalance(address);
    if (balance < stakeWei) {
      console.warn(`[lockStake] Player ${playerId} wallet ${address} has ${ethers.formatEther(balance)} ETH — need ${stakeEth} ETH. Skipping.`);
      return null;
    }

    const contract = getEscrowContract(playerSigner);
    const tx = await contract.lockStake(toBytes32(matchId), address, {
      value: stakeWei,
      gasLimit: 150000,
    });

    await tx.wait();
    console.log(`[lockStake] match=${matchId} player=${playerId} tx=${tx.hash}`);
    return tx.hash as string;
  } catch (err) {
    console.error(`[lockStake] Failed for match ${matchId} player ${playerId}:`, err);
    return null;
  }
}

export async function writeAttestationOnChain(
  matchId: string,
  winnerAddress: string,
  attestation: Attestation
): Promise<{ txHash: string; payout: string } | null> {
  if (!config.chain.escrowAddress) {
    console.warn('ESCROW_CONTRACT_ADDRESS not set — skipping on-chain resolve');
    return null;
  }

  try {
    const signer = getTEESigner();
    const contract = getEscrowContract(signer);

    const attestationBytes = ethers.toUtf8Bytes(JSON.stringify(attestation));
    const signatureBytes = ethers.toUtf8Bytes(attestation.signature);

    const tx = await contract.resolveMatch(
      toBytes32(matchId),
      winnerAddress,
      attestationBytes,
      signatureBytes,
      { gasLimit: 300000 }
    );

    const receipt = await tx.wait();

    let payout = '0';
    for (const log of receipt.logs) {
      try {
        const parsed = contract.interface.parseLog(log);
        if (parsed?.name === 'MatchResolved') {
          payout = ethers.formatEther(parsed.args.payout);
        }
      } catch { /* not our event */ }
    }

    console.log(`[resolveMatch] match=${matchId} winner=${winnerAddress} tx=${tx.hash}`);
    return { txHash: tx.hash as string, payout };
  } catch (err) {
    console.error('[resolveMatch] Failed:', err);
    return null;
  }
}

export function derivePlayerWallet(playerId: string): { address: string; privateKey: string } {
  const seed = ethers.id(`minecraft-tee-player-${playerId}-${config.chain.walletSeed}`);
  const wallet = new ethers.Wallet(seed);
  return { address: wallet.address, privateKey: wallet.privateKey };
}
