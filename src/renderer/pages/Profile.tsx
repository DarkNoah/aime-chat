import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from '@/renderer/components/ui/avatar';
import { Button } from '@/renderer/components/ui/button';
import { Input } from '@/renderer/components/ui/input';
import { Label } from '@/renderer/components/ui/label';
import { ScrollArea } from '@/renderer/components/ui/scroll-area';
import { useAuth } from '@/renderer/hooks/use-auth';
import { useHeader } from '@/renderer/hooks/use-title';
import { FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router-dom';

function getInitials(name?: string, email?: string) {
  const source = name?.trim() || email?.trim() || '';
  if (!source) {
    return '?';
  }
  return source.slice(0, 1).toUpperCase();
}

export default function ProfilePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { setTitle } = useHeader();
  const { enabled, user, openLogin, signOut, updateProfile } = useAuth();
  const [name, setName] = useState(user?.name ?? '');
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setTitle(t('auth.profile'));
  }, [setTitle, t]);

  useEffect(() => {
    setName(user?.name ?? '');
  }, [user?.name]);

  if (!enabled) {
    return <Navigate to="/chat" replace />;
  }

  if (!user) {
    return (
      <div className="flex h-full flex-col items-start justify-center gap-3 p-6">
        <h2 className="text-lg font-medium">{t('auth.profile')}</h2>
        <p className="text-sm text-muted-foreground">
          {t('auth.profile_signed_out')}
        </p>
        <Button onClick={openLogin}>{t('auth.sign_in')}</Button>
      </div>
    );
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const nextName = name.trim();
    if (!nextName) {
      setError(t('auth.name_required'));
      return;
    }
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      await updateProfile({ name: nextName });
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.update_failed'));
    } finally {
      setSaving(false);
    }
  };

  const onSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
      navigate('/chat');
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6 p-6">
        <div className="flex items-center gap-4">
          <Avatar className="size-14">
            {user.image ? (
              <AvatarImage src={user.image} alt={user.name} />
            ) : null}
            <AvatarFallback>
              {getInitials(user.name, user.email)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <h2 className="truncate text-lg font-medium">
              {user.name || user.email}
            </h2>
            <p className="truncate text-sm text-muted-foreground">
              {user.email}
            </p>
          </div>
        </div>

        <form onSubmit={onSubmit} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="profile-name">{t('auth.name')}</Label>
            <Input
              id="profile-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setSaved(false);
              }}
              disabled={saving}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="profile-email">{t('auth.email')}</Label>
            <Input id="profile-email" value={user.email} disabled />
          </div>
          {user.username ? (
            <div className="grid gap-1.5">
              <Label htmlFor="profile-username">{t('auth.username')}</Label>
              <Input
                id="profile-username"
                value={user.displayUsername || user.username}
                disabled
              />
            </div>
          ) : null}
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          {saved ? (
            <p className="text-sm text-muted-foreground">
              {t('auth.profile_saved')}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              disabled={saving || name.trim() === user.name}
            >
              {saving ? t('auth.saving') : t('auth.save_profile')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onSignOut}
              disabled={signingOut}
            >
              {signingOut ? t('auth.signing_out') : t('auth.sign_out')}
            </Button>
          </div>
        </form>
      </div>
    </ScrollArea>
  );
}
