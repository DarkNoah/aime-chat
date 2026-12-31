import { AppLogo } from '@/renderer/components/app-logo';
import { Alert, AlertDescription } from '@/renderer/components/ui/alert';
import { Button } from '@/renderer/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/renderer/components/ui/dialog';
import { Input } from '@/renderer/components/ui/input';
import { InputPassword } from '@/renderer/components/ui/input-password';
import { Label } from '@/renderer/components/ui/label';
import { Spinner } from '@/renderer/components/ui/spinner';
import { useAuth } from '@/renderer/hooks/use-auth';
import { useGlobal } from '@/renderer/hooks/use-global';
import { IconAlertCircle } from '@tabler/icons-react';
import { FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function LoginDialog() {
  const { t } = useTranslation();
  const { appInfo } = useGlobal();
  const { enabled, loginOpen, setLoginOpen, signIn } = useAuth();
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!loginOpen) {
      setAccount('');
      setPassword('');
      setError('');
      setSubmitting(false);
    }
  }, [loginOpen]);

  if (!enabled) {
    return null;
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!account.trim() || !password) {
      setError(t('auth.required'));
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      await signIn({ account: account.trim(), password });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.sign_in_failed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={loginOpen} onOpenChange={setLoginOpen}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-[380px]">
        <form onSubmit={onSubmit} className="flex flex-col">
          <DialogHeader className="items-center gap-3 px-6 pt-7 pb-5 text-center sm:text-center">
            <AppLogo className="size-10 rounded-lg" />
            <div className="grid gap-1.5">
              <DialogTitle className="text-lg">
                {t('auth.sign_in_title', {
                  name: appInfo?.name || 'AIME Chat',
                })}
              </DialogTitle>
              <DialogDescription>
                {t('auth.sign_in_description')}
              </DialogDescription>
            </div>
          </DialogHeader>
          <div className="grid gap-4 px-6 pb-6">
            <div className="grid gap-1.5">
              <Label htmlFor="auth-account">{t('auth.account')}</Label>
              <Input
                id="auth-account"
                autoComplete="username"
                autoFocus
                value={account}
                onChange={(event) => setAccount(event.target.value)}
                placeholder={t('auth.account_placeholder')}
                disabled={submitting}
                aria-invalid={Boolean(error)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="auth-password">{t('auth.password')}</Label>
              <InputPassword
                id="auth-password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={t('auth.password_placeholder')}
                disabled={submitting}
                aria-invalid={Boolean(error)}
              />
            </div>
            {error ? (
              <Alert variant="destructive" className="px-3 py-2">
                <IconAlertCircle />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            <div className="grid gap-2 pt-1">
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? (
                  <>
                    <Spinner />
                    {t('auth.signing_in')}
                  </>
                ) : (
                  t('auth.sign_in')
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full"
                onClick={() => setLoginOpen(false)}
                disabled={submitting}
              >
                {t('auth.cancel')}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
