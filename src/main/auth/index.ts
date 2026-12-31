import log from 'electron-log';
import { BrowserWindow } from 'electron';
import { createAuthClient } from 'better-auth/client';
import { usernameClient } from 'better-auth/client/plugins';
import { electronClient } from '@better-auth/electron/client';
import { BaseManager } from '../BaseManager';
import { channel } from '../ipc/IpcController';
import { AuthChannel } from '@/types/ipc-channel';
import type {
  AuthSession,
  AuthSignInInput,
  AuthState,
  AuthUpdateProfileInput,
  AuthUser,
} from '@/types/auth';
import { AUTH_PROTOCOL_SCHEME, getAuthBaseUrl, getAuthOrigin } from './config';
import { createAuthStorage } from './storage';

type AuthClient = ReturnType<typeof createAuthClient>;

type AuthErrorLike = {
  message?: string;
  status?: number;
  statusText?: string;
  code?: string;
};

function getErrorMessage(error: unknown, fallback: string): string {
  if (!error) {
    return fallback;
  }
  if (typeof error === 'string' && error.trim()) {
    return error;
  }
  if (typeof error === 'object') {
    const value = error as AuthErrorLike;
    if (value.message?.trim()) {
      return value.message;
    }
    if (value.statusText?.trim()) {
      return value.statusText;
    }
  }
  return fallback;
}

function isMissingEndpoint(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const { status } = error as AuthErrorLike;
  return status === 404 || status === 405;
}

function toAuthUser(
  user: Record<string, any> | null | undefined,
): AuthUser | null {
  if (!user?.id) {
    return null;
  }
  return {
    id: String(user.id),
    name: String(user.name ?? ''),
    email: String(user.email ?? ''),
    emailVerified: Boolean(user.emailVerified),
    image: user.image ?? null,
    username: user.username ?? null,
    displayUsername: user.displayUsername ?? null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function toAuthSession(
  data: Record<string, any> | null | undefined,
): AuthSession | null {
  const user = toAuthUser(data?.user);
  if (!user || !data?.session) {
    return null;
  }
  return {
    user,
    session: {
      id: String(data.session.id ?? ''),
      userId: String(data.session.userId ?? user.id),
      expiresAt: data.session.expiresAt,
      token: data.session.token,
    },
  };
}

function broadcastAuthState(state: AuthState) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(AuthChannel.Changed, state);
    }
  }
}

async function signInWithAccount(
  client: AuthClient,
  account: string,
  password: string,
) {
  const usernameResult = await client.signIn.username({
    username: account,
    password,
  });
  if (!usernameResult.error || !isMissingEndpoint(usernameResult.error)) {
    return usernameResult;
  }
  return client.signIn.email({
    email: account,
    password,
  });
}

class AuthManager extends BaseManager {
  private client: AuthClient | null = null;

  private setupStarted = false;

  private cachedSession: AuthSession | null | undefined;

  private sessionReadAt = 0;

  async init(): Promise<void> {
    this.setup();
    if (this.client) {
      await this.readSession();
      await this.syncHubModels();
    }
  }

  setup() {
    if (this.setupStarted) {
      return;
    }
    this.setupStarted = true;

    const baseUrl = getAuthBaseUrl();
    if (!baseUrl) {
      return;
    }

    const origin = getAuthOrigin(baseUrl);

    this.client = createAuthClient({
      baseURL: baseUrl,
      fetchOptions: {
        headers: {
          origin,
        },
      },
      plugins: [
        usernameClient(),
        electronClient({
          signInURL: `${origin}/sign-in`,
          protocol: {
            scheme: AUTH_PROTOCOL_SCHEME,
          },
          storage: createAuthStorage(),
        }),
      ],
    });

    this.client.setupMain({
      csp: false,
      scheme: false,
      bridges: false,
    });

    log.info(`[auth] Better Auth enabled with base URL ${baseUrl}`);
  }

  private requireClient(): AuthClient {
    if (!this.client) {
      throw new Error('Authentication is not configured');
    }
    return this.client;
  }

  public getCookie(): string {
    if (!this.client) {
      return '';
    }
    try {
      const client = this.client as AuthClient & { getCookie?: () => string };
      return client.getCookie?.() ?? '';
    } catch (error) {
      log.warn('[auth] failed to read session cookie', error);
      return '';
    }
  }

  public async getRequestHeaders(): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    const baseUrl = getAuthBaseUrl();
    if (baseUrl) {
      headers.origin = getAuthOrigin(baseUrl);
    }
    const cookie = this.getCookie();
    if (cookie) {
      headers.cookie = cookie;
    }
    const session = await this.readSession();
    if (session?.session.token) {
      headers.Authorization = `Bearer ${session.session.token}`;
    }
    return headers;
  }

  private async syncHubModels(): Promise<void> {
    try {
      const { bindHubAuth, hubModels } =
        await import('../providers/hub-models');
      bindHubAuth({
        getSession: () => this.getSession(),
        getRequestHeaders: () => this.getRequestHeaders(),
      });
      await hubModels.sync();
    } catch (error) {
      log.warn('[auth] failed to sync hub models', error);
    }
  }

  private clearSessionCache() {
    this.cachedSession = undefined;
    this.sessionReadAt = 0;
  }

  private async readSession(): Promise<AuthSession | null> {
    if (!this.client) {
      return null;
    }
    if (
      this.cachedSession !== undefined &&
      Date.now() - this.sessionReadAt < 15_000
    ) {
      return this.cachedSession;
    }
    try {
      const result = await this.client.getSession();
      if (result.error) {
        log.warn('[auth] failed to read session', result.error);
        return this.cachedSession ?? null;
      }
      const session = toAuthSession(result.data as Record<string, any> | null);
      this.cachedSession = session;
      this.sessionReadAt = Date.now();
      return session;
    } catch (error) {
      log.warn('[auth] failed to read session', error);
      return this.cachedSession ?? null;
    }
  }

  private async emitState(): Promise<AuthState> {
    const state = await this.getState();
    broadcastAuthState(state);
    return state;
  }

  @channel(AuthChannel.GetState)
  public async getState(): Promise<AuthState> {
    return {
      enabled: Boolean(this.client),
      session: await this.readSession(),
    };
  }

  @channel(AuthChannel.GetSession)
  public async getSession(): Promise<AuthSession | null> {
    return this.readSession();
  }

  @channel(AuthChannel.SignIn)
  public async signIn(input: AuthSignInInput): Promise<AuthSession> {
    const client = this.requireClient();
    const account = input?.account?.trim();
    const password = input?.password ?? '';

    if (!account || !password) {
      throw new Error('Account and password are required');
    }

    let result;
    try {
      result = account.includes('@')
        ? await client.signIn.email({
            email: account,
            password,
          })
        : await signInWithAccount(client, account, password);
    } catch (error) {
      throw new Error(getErrorMessage(error, 'Sign in failed'));
    }

    if (result.error) {
      throw new Error(getErrorMessage(result.error, 'Sign in failed'));
    }

    this.clearSessionCache();
    const session = (await this.readSession()) ?? toAuthSession(result.data);
    if (!session) {
      throw new Error('Sign in succeeded but no session was returned');
    }

    await this.emitState();
    await this.syncHubModels();
    return session;
  }

  @channel(AuthChannel.SignOut)
  public async signOut(): Promise<void> {
    if (!this.client) {
      return;
    }
    try {
      const result = await this.client.signOut();
      if (result.error) {
        throw new Error(getErrorMessage(result.error, 'Sign out failed'));
      }
    } catch (error) {
      throw new Error(getErrorMessage(error, 'Sign out failed'));
    }
    this.clearSessionCache();
    await this.emitState();
    await this.syncHubModels();
  }

  @channel(AuthChannel.UpdateProfile)
  public async updateProfile(
    input: AuthUpdateProfileInput,
  ): Promise<AuthSession> {
    const client = this.requireClient();
    const payload: AuthUpdateProfileInput = {};
    if (typeof input?.name === 'string') {
      payload.name = input.name.trim();
    }
    if (input && 'image' in input) {
      payload.image = input.image ?? null;
    }

    const result = await client.updateUser(payload);
    if (result.error) {
      throw new Error(
        getErrorMessage(result.error, 'Failed to update profile'),
      );
    }

    const session = await this.readSession();
    if (!session) {
      throw new Error('Profile updated but no session was returned');
    }
    await this.emitState();
    return session;
  }
}

export const authManager = new AuthManager();
