export type TransferStatus = 'idle' | 'preparing' | 'transferring' | 'completing' | 'completed' | 'failed' | 'cancelled' | 'paused' | 'resuming' | 'waiting' | 'history';
export type TransferDirection = 'send' | 'receive';

export interface FileMetadata {
  type: 'file-metadata';
  transferId?: string;       // for resume correlation
  fileName: string;
  fileSize: number;
  fileType: string;
  chunkSize: number;
  totalChunks: number;
  senderIsFirefox?: boolean; // Firefox SCTP cap — receiver uses this to know sender's limit
}

export interface TransferComplete {
  type: 'transfer-complete';
  fileName: string;
  totalChunks: number;
  fileSize: number;
  rootHash?: string;
  chunkHashes?: string[];
}

// --- Resume Protocol Types ---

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
  receivedChunks: number;   // count of chunks stored in DB
  status: TransferStatus;
  direction: TransferDirection;
  rootHash?: string;        // from sender's transfer-complete signal
  chunkHashes?: string[];   // from sender's transfer-complete signal
  createdAt: number;        // Date.now()
  updatedAt: number;        // Date.now()
}

export interface StoredChunk {
  transferId: string;
  index: number;
  data: Uint8Array<ArrayBuffer>;
}

export interface ResumeInit {
  type: 'resume-init';
  transferId: string;
  roomId: string;
  fileName: string;
  fileSize: number;
}

export interface NackReport {
  type: 'nack-report';
  transferId: string;
  roomId: string;
  missingRanges: NackRange[];
  totalChunks: number;
}

export interface ResumeReady {
  type: 'resume-ready';
  transferId: string;
  roomId: string;
}

export type TransferMessage = FileMetadata | TransferComplete | ResumeInit | NackReport | ResumeReady;

export interface TransferProgress {
  bytesTransferred: number;
  totalBytes: number;
  percentage: number;
  chunksTransferred: number;
  totalChunks: number;
  speed: number;       // bytes per second
  eta: number;         // seconds remaining
}

export interface TransferState {
  status: TransferStatus;
  direction: TransferDirection | null;
  file: File | null;
  fileMetadata: FileMetadata | null;
  progress: TransferProgress;
  error: string | null;
  startTime: number | null;
}

export interface TransferItem {
  id: string; // matches transferId in DB
  file: File | null; // null for receiver
  metadata: FileMetadata | null;
  progress: TransferProgress;
  status: TransferStatus;
  direction: TransferDirection;
  error: string | null;
  startTime: number | null;
  verificationStatus: 'verifying' | 'verified' | 'mismatch' | 'unverified' | null;
}

export type ChunkTier = 'tiny' | 'medium' | 'large' | 'huge';
