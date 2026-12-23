export type TransferStatus = 'idle' | 'preparing' | 'transferring' | 'completing' | 'completed' | 'failed' | 'cancelled' | 'paused' | 'waiting' | 'history';
export type TransferDirection = 'send' | 'receive';

interface Envelope {
  version: 1;
  transferId: string;
}

export interface FileIdentity {
  fileName: string;
  fileSize: number;
  fileType: string;
  fingerprint: string;
}

export interface FileMetadata extends Envelope, FileIdentity {
  type: 'file-metadata' | 'resume-init';
  requestId?: string;
  chunkSize: number;
  totalChunks: number;
}

export interface Ready extends Envelope {
  type: 'ready';
  requestId?: string;
  chunkSize: number;
  missing: NackRange[];
}

export interface Receipt extends Envelope {
  type: 'transfer-complete' | 'ack';
  totalChunks: number;
  fileSize: number;
  rootHash: string;
}

export type Control = FileMetadata | Ready | Receipt
  | (Envelope & { type: 'stored'; count: number })
  | (Envelope & { type: 'cancel' | 'error' | 'storage-full' });

export interface NackRange {
  start: number;  // first missing chunk index (inclusive)
  end: number;    // last missing chunk index (inclusive)
}

export interface TransferSession {
  id: string;               // UUID for this transfer session
  roomId: string;           // Room ID for reconnection
  fileName: string;
  fileSize: number;
  fileType: string;
  chunkSize: number;
  totalChunks: number;
  fingerprint?: string;
  receivedBytes?: number;
  receivedChunks: number;   // count of chunks stored in DB
  status: TransferStatus;
  direction: TransferDirection;
  rootHash?: string;        // from sender's transfer-complete signal
  createdAt: number;        // Date.now()
  updatedAt: number;        // Date.now()
}

export interface StoredChunk {
  transferId: string;
  index: number;
  data: Uint8Array<ArrayBuffer>;
}

export interface TransferProgress {
  bytesTransferred: number;
  totalBytes: number;
  percentage: number;
  chunksTransferred: number;
  totalChunks: number;
  speed: number;       // bytes per second
  eta: number;         // seconds remaining
}

export interface TransferItem {
  id: string; // matches transferId in DB
  file: File | null; // null for receivers and pending reselection
  source?: FileIdentity;
  committedBytes?: number;
  metadata: FileMetadata | null;
  progress: TransferProgress;
  status: TransferStatus;
  direction: TransferDirection;
  error: string | null;
  startTime: number | null;
  verificationStatus: 'verifying' | 'verified' | null;
}

export type ChunkTier = 'tiny' | 'medium' | 'large' | 'huge';
