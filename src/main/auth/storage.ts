import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import type { Storage } from '@better-auth/electron/client';

const STORE_FILE = 'auth-storage.json';

function getStorePath() {
  return path.join(app.getPath('userData'), STORE_FILE);
}

function readStore(): Record<string, unknown> {
  try {
    const raw = fs.readFileSync(getStorePath(), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Missing or unreadable storage starts empty.
  }
  return {};
}

function writeStore(store: Record<string, unknown>) {
  const storePath = getStorePath();
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  fs.writeFileSync(storePath, JSON.stringify(store), 'utf8');
}

export function createAuthStorage(): Storage {
  return {
    getItem(key: string) {
      const store = readStore();
      return key in store ? store[key] : null;
    },
    setItem(key: string, value: unknown) {
      const store = readStore();
      store[key] = value;
      writeStore(store);
    },
  };
}
