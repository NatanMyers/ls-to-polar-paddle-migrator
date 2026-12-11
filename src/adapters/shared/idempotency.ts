import type { CanonicalBillingEvent } from '../../types/billing.js';

export interface IdempotencyStore {
  /**
   * Atomically attempts to claim processing ownership for an idempotency key.
   * Returns true if claimed (first time seen), false if already claimed or completed.
   */
  claim(key: string): Promise<boolean>;
  /** Marks a claimed key as permanently processed. */
  markCompleted(key: string): Promise<void>;
  /** Releases a claimed key if handler throws so webhook retries can re-process safely. */
  release(key: string): Promise<void>;
  /** Checks whether a key is currently recorded. */
  has(key: string): Promise<boolean>;
}

interface StoreEntry {
  state: 'processing' | 'completed';
  updatedAt: number;
}

/**
 * Reference in-memory idempotency store for unit tests and single-instance workers.
 * For production multi-instance deployments, back `IdempotencyStore` with a Postgres
 * unique constraint (`INSERT INTO webhook_events (idempotency_key) VALUES ($1) ON CONFLICT DO NOTHING`)
 * or Redis `SET key value NX EX 86400`.
 */
export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly entries = new Map<string, StoreEntry>();
  private readonly ttlMs: number | null;

  constructor(options?: { ttlMs?: number }) {
    this.ttlMs = options?.ttlMs ?? null;
  }

  private pruneExpired(key: string): void {
    if (this.ttlMs === null) {
      return;
    }
    const entry = this.entries.get(key);
    if (entry && Date.now() - entry.updatedAt > this.ttlMs) {
      this.entries.delete(key);
    }
  }

  async has(key: string): Promise<boolean> {
    this.pruneExpired(key);
    return this.entries.has(key);
  }

  async claim(key: string): Promise<boolean> {
    this.pruneExpired(key);
    if (this.entries.has(key)) {
      return false;
    }
    this.entries.set(key, { state: 'processing', updatedAt: Date.now() });
    return true;
  }

  async markCompleted(key: string): Promise<void> {
    this.entries.set(key, { state: 'completed', updatedAt: Date.now() });
  }

  async release(key: string): Promise<void> {
    const existing = this.entries.get(key);
    if (existing?.state === 'processing') {
      this.entries.delete(key);
    }
  }
}

export interface IdempotentProcessResult<T> {
  status: 'processed' | 'duplicate';
  idempotencyKey: string;
  result?: T;
}

export async function processWebhookIdempotently<T>(
  event: CanonicalBillingEvent,
  store: IdempotencyStore,
  handler: (event: CanonicalBillingEvent) => Promise<T>
): Promise<IdempotentProcessResult<T>> {
  const claimed = await store.claim(event.idempotencyKey);
  if (!claimed) {
    return {
      status: 'duplicate',
      idempotencyKey: event.idempotencyKey,
    };
  }

  try {
    const result = await handler(event);
    await store.markCompleted(event.idempotencyKey);
    return {
      status: 'processed',
      idempotencyKey: event.idempotencyKey,
      result,
    };
  } catch (error) {
    await store.release(event.idempotencyKey);
    throw error;
  }
}

export const WEBHOOK_IDEMPOTENCY_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS billing_webhook_events (
  idempotency_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`.trim();
