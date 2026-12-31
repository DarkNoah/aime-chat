import log from 'electron-log';
import { app, BrowserWindow } from 'electron';
import { Providers } from '@/entities/providers';
import { ProviderChannel } from '@/types/ipc-channel';
import {
  ProviderType,
  type Provider,
  type ProviderModel,
} from '@/types/provider';
import type { AuthSession } from '@/types/auth';
import { getAuthBaseUrl } from '../auth/config';

export const HUB_PROVIDER_TYPE = ProviderType.OPENAI;

type HubAuthAdapter = {
  getSession: () => Promise<AuthSession | null>;
  getRequestHeaders: () => Promise<Record<string, string>>;
};

type HubModelRecord = {
  id?: unknown;
  name?: unknown;
};

let hubAuth: HubAuthAdapter | null = null;

export function bindHubAuth(adapter: HubAuthAdapter) {
  hubAuth = adapter;
}

export function getHubProviderId(): string {
  return process.env.APP_NAME?.trim() || app.getName() || 'aime-chat';
}

export function getHubProviderName(): string {
  return getHubProviderId();
}

export function getHubApiBase(): string | undefined {
  const baseUrl = getAuthBaseUrl();
  return baseUrl ? `${baseUrl}/v1` : undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function readModelRecords(payload: unknown): unknown[] | null {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const value = payload as { data?: unknown; models?: unknown };
  if (Array.isArray(value.data)) {
    return value.data;
  }
  if (Array.isArray(value.models)) {
    return value.models;
  }
  return null;
}

export function parseHubModels(payload: unknown): ProviderModel[] {
  const records = readModelRecords(payload);
  if (!records) {
    throw new Error('Hub models response is invalid');
  }

  const models: ProviderModel[] = [];
  const seen = new Set<string>();
  records.forEach((item) => {
    if (!item || typeof item !== 'object') {
      return;
    }
    const record = item as HubModelRecord;
    const id = asNonEmptyString(record.id);
    if (!id || seen.has(id)) {
      return;
    }
    seen.add(id);
    models.push({
      id,
      name: asNonEmptyString(record.name) || id,
      isActive: true,
      providerType: HUB_PROVIDER_TYPE,
      modalities: {
        input: ['text'],
        output: ['text'],
      },
      tool_call: true,
    });
  });
  return models;
}

function broadcastHubModelsChanged() {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(ProviderChannel.Changed);
    }
  }
}

class HubModelsStore {
  private models: ProviderModel[] = [];

  private signedIn = false;

  private lastError: string | null = null;

  private headers: Record<string, string> = {};

  private inflight: Promise<void> | null = null;

  private hasSynced = false;

  isSignedIn(): boolean {
    return this.signedIn;
  }

  getModels(): ProviderModel[] {
    return this.models;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  getRequestHeaders(): Record<string, string> {
    return { ...this.headers };
  }

  getApiKey(): string {
    const authorization = this.headers.Authorization;
    if (!authorization) {
      return 'hub-session';
    }
    return authorization.replace(/^Bearer\s+/i, '') || 'hub-session';
  }

  toProvider(): Provider | null {
    if (!this.signedIn) {
      return null;
    }
    return {
      id: getHubProviderId(),
      name: getHubProviderName(),
      type: HUB_PROVIDER_TYPE,
      isActive: true,
      isStatic: true,
      readOnly: true,
      hasChatModel: true,
      models: this.models,
    };
  }

  toProviderEntity(): Providers | null {
    if (!this.signedIn) {
      return null;
    }
    const provider = new Providers();
    const headers = this.getRequestHeaders();
    delete headers.Accept;
    delete headers.Authorization;
    provider.id = getHubProviderId();
    provider.name = getHubProviderName();
    provider.type = HUB_PROVIDER_TYPE;
    provider.isActive = true;
    provider.isStatic = true;
    provider.apiBase = getHubApiBase();
    provider.apiKey = this.getApiKey();
    provider.models = this.models;
    provider.config = { headers };
    return provider;
  }

  async sync(): Promise<void> {
    if (this.inflight) {
      return this.inflight;
    }
    this.inflight = this.doSync().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  async ensureSynced(): Promise<void> {
    if (this.hasSynced) {
      return;
    }
    await this.sync();
  }

  reset() {
    this.clear();
    this.inflight = null;
  }

  private clear() {
    this.models = [];
    this.signedIn = false;
    this.lastError = null;
    this.headers = {};
    this.hasSynced = false;
  }

  private async doSync(): Promise<void> {
    const previous = JSON.stringify({
      signedIn: this.signedIn,
      models: this.models.map((model) => model.id),
      error: this.lastError,
    });
    const baseUrl = getAuthBaseUrl();
    if (!baseUrl || !hubAuth) {
      this.clear();
    } else {
      const session = await hubAuth.getSession();
      if (!session) {
        this.clear();
      } else {
        this.signedIn = true;
        try {
          this.headers = await hubAuth.getRequestHeaders();
          const response = await fetch(`${baseUrl}/v1/models`, {
            method: 'GET',
            headers: this.headers,
          });
          const text = await response.text();
          if (!response.ok) {
            throw new Error(
              `Failed to load hub models (${response.status} ${response.statusText})`,
            );
          }
          const trimmed = text.trim();
          if (!trimmed || trimmed.startsWith('<')) {
            throw new Error('Hub models response is not JSON');
          }
          this.models = parseHubModels(JSON.parse(trimmed));
          this.lastError = null;
          log.info(
            `[hub] loaded ${this.models.length} models from ${baseUrl}/v1/models`,
          );
        } catch (error) {
          this.models = [];
          this.lastError =
            error instanceof Error
              ? error.message
              : 'Failed to load hub models';
          log.warn('[hub] failed to load models', error);
        }
      }
    }
    this.hasSynced = true;
    const next = JSON.stringify({
      signedIn: this.signedIn,
      models: this.models.map((model) => model.id),
      error: this.lastError,
    });
    if (previous !== next) {
      broadcastHubModelsChanged();
    }
  }
}

export const hubModels = new HubModelsStore();

export function isHubProviderId(id: string | undefined): boolean {
  return Boolean(id) && id === getHubProviderId();
}
