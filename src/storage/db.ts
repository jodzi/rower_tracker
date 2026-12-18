import type { WorkoutSession } from '../session/recorder';

export const DB_NAME = 'rower-tracker-db';
export const DB_VERSION = 1;
export const SESSIONS_STORE = 'sessions';
const STARTED_AT_INDEX = 'by_startedAt';

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class SessionRepository {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private dbInstance: IDBDatabase | null = null;

  constructor(private readonly dbName = DB_NAME) {}

  async saveSession(session: WorkoutSession): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction(SESSIONS_STORE, 'readwrite');
    tx.objectStore(SESSIONS_STORE).put(session);
    await transactionDone(tx);
  }

  async getSession(id: string): Promise<WorkoutSession | null> {
    const db = await this.openDb();
    const tx = db.transaction(SESSIONS_STORE, 'readonly');
    const result = await requestToPromise(
      tx.objectStore(SESSIONS_STORE).get(id) as IDBRequest<WorkoutSession | undefined>,
    );
    await transactionDone(tx);
    return result ?? null;
  }

  async listSessions(): Promise<WorkoutSession[]> {
    const db = await this.openDb();
    const tx = db.transaction(SESSIONS_STORE, 'readonly');
    const index = tx.objectStore(SESSIONS_STORE).index(STARTED_AT_INDEX);
    const sessions = await requestToPromise(index.getAll() as IDBRequest<WorkoutSession[]>);
    await transactionDone(tx);
    // Return newest-first.
    return [...sessions].sort((a, b) => b.startedAt - a.startedAt);
  }

  async updateSessionNote(id: string, note: string): Promise<WorkoutSession | null> {
    const db = await this.openDb();
    const tx = db.transaction(SESSIONS_STORE, 'readwrite');
    const store = tx.objectStore(SESSIONS_STORE);
    const existing = await requestToPromise(
      store.get(id) as IDBRequest<WorkoutSession | undefined>,
    );
    if (!existing) {
      await transactionDone(tx);
      return null;
    }

    const updated: WorkoutSession = { ...existing, note };
    store.put(updated);
    await transactionDone(tx);
    return updated;
  }

  async deleteSession(id: string): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction(SESSIONS_STORE, 'readwrite');
    tx.objectStore(SESSIONS_STORE).delete(id);
    await transactionDone(tx);
  }

  close(): void {
    if (this.dbInstance) {
      this.dbInstance.close();
      this.dbInstance = null;
    }
    this.dbPromise = null;
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) {
      return this.dbPromise;
    }

    this.dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB is unavailable in this environment'));
        return;
      }

      const req = indexedDB.open(this.dbName, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
          const store = db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
          store.createIndex(STARTED_AT_INDEX, 'startedAt', { unique: false });
        }
      };
      req.onsuccess = () => {
        this.dbInstance = req.result;
        this.dbInstance.onversionchange = () => {
          this.close();
        };
        resolve(req.result);
      };
      req.onerror = () => {
        this.dbPromise = null;
        reject(req.error ?? new Error('Failed to open IndexedDB'));
      };
    });

    return this.dbPromise;
  }
}
