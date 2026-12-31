export type AuthUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null;
  username?: string | null;
  displayUsername?: string | null;
  createdAt?: string | Date;
  updatedAt?: string | Date;
};

export type AuthSession = {
  user: AuthUser;
  session: {
    id: string;
    userId: string;
    expiresAt: string | Date;
    token?: string;
  };
};

export type AuthSignInInput = {
  account: string;
  password: string;
};

export type AuthUpdateProfileInput = {
  name?: string;
  image?: string | null;
};

export type AuthState = {
  enabled: boolean;
  session: AuthSession | null;
};
