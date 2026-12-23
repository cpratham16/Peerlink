import { createCRC32, createSHA256, type IHasher } from 'hash-wasm';
import type { MerkleTree } from 'merkletreejs';
import type { ChunkTier } from '../types/transfer';
import { Buffer } from 'buffer'; // Requires polyfill in Vite if not available natively

export type VerificationMode = 'full-file' | 'crc32-per-chunk' | 'merkle-sha256';

export function getVerificationMode(tier: ChunkTier): VerificationMode {
  if (tier === 'tiny') return 'full-file';
  if (tier === 'medium') return 'crc32-per-chunk';
  return 'merkle-sha256';
}

export async function computeSHA256(data: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

let crc32Instance: IHasher | null = null;
export async function computeCRC32(data: ArrayBuffer): Promise<string> {
  if (!crc32Instance) crc32Instance = await createCRC32();
  crc32Instance.init();
  crc32Instance.update(new Uint8Array(data));
  return crc32Instance.digest();
}

let sha256Instance: IHasher | null = null;
export async function buildMerkleTree(hashes: string[]): Promise<MerkleTree> {
  const { MerkleTree } = await import('merkletreejs');
  if (!sha256Instance) sha256Instance = await createSHA256();
  
  const syncHash = (data: Buffer | string) => {
    sha256Instance!.init();
    sha256Instance!.update(typeof data === 'string' ? Buffer.from(data, 'hex') : new Uint8Array(data));
    return Buffer.from(sha256Instance!.digest(), 'hex');
  };

  const leafBuffers = hashes.map(h => Buffer.from(h, 'hex'));
  return new MerkleTree(leafBuffers, syncHash, {
    isBitcoinTree: false
  });
}
