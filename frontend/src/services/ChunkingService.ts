import type { ChunkTier } from '../types/transfer';

// Chromium SCTP max message size is 256KB. Never exceed this.
const CHUNK_TIERS = {
  tiny:   16  * 1024,  // 16KB — files < 1MB
  medium: 64  * 1024,  // 64KB — files 1-100MB (universal cross-browser safe)
  large:  256 * 1024,  // 256KB — files 100MB-1GB (Chromium SCTP max)
  huge:   64  * 1024,  // 64KB — files > 1GB (prioritize resume granularity)
} as const;

const SIZE_BOUNDARIES = {
  TINY_MAX:   1   * 1024 * 1024,        // 1MB
  MEDIUM_MAX: 100 * 1024 * 1024,        // 100MB
  LARGE_MAX:  1024 * 1024 * 1024,       // 1GB
} as const;

// Firefox has a lower SCTP fragmentation limit — cap chunks at 64KB when sender is Firefox.
// This prevents silent chunk corruption/drops on Chrome<→Firefox transfers in the `large` tier.
const FIREFOX_CHUNK_CAP = 64 * 1024;

export function isFirefox(): boolean {
  return typeof navigator !== 'undefined' &&
    navigator.userAgent.toLowerCase().includes('firefox');
}

export function getChunkTier(fileSize: number): ChunkTier {
  if (fileSize < SIZE_BOUNDARIES.TINY_MAX) return 'tiny';
  if (fileSize < SIZE_BOUNDARIES.MEDIUM_MAX) return 'medium';
  if (fileSize < SIZE_BOUNDARIES.LARGE_MAX) return 'large';
  return 'huge';
}

export function getChunkSize(fileSize: number): number {
  const tier = getChunkTier(fileSize);
  const size = CHUNK_TIERS[tier];
  // Cap at 64KB if the sender's browser is Firefox
  return isFirefox() ? Math.min(size, FIREFOX_CHUNK_CAP) : size;
}

export function getTotalChunks(fileSize: number): number {
  if (fileSize === 0) return 0;
  const chunkSize = getChunkSize(fileSize);
  return Math.ceil(fileSize / chunkSize);
}

export { CHUNK_TIERS, SIZE_BOUNDARIES };

