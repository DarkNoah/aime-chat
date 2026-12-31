import { useState } from 'react';
import { AppWindow, Minimize2, PictureInPicture2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import type { WindowMode } from '@/types/app';
import { useGlobal } from '@/renderer/hooks/use-global';
import { Button } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';

const MODE_ICONS = {
  normal: AppWindow,
  compact: Minimize2,
  floating: PictureInPicture2,
} as const;

export function WindowModeToggle() {
  const { t } = useTranslation();
  const { appInfo, setWindowMode } = useGlobal();
  const [switching, setSwitching] = useState(false);
  const currentMode = appInfo?.windowMode?.current ?? 'normal';
  const Icon = MODE_ICONS[currentMode] ?? AppWindow;
  const label = t('chat.window_mode');

  const handleChange = async (mode: WindowMode) => {
    if (mode === currentMode) {
      return;
    }
    setSwitching(true);
    try {
      await setWindowMode(mode, false);
    } catch {
      toast.error(t('settings.window_mode_change_failed'));
    } finally {
      setSwitching(false);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          aria-label={label}
          title={label}
          disabled={switching}
        >
          <Icon className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={currentMode}
          onValueChange={(value) => handleChange(value as WindowMode)}
        >
          <DropdownMenuRadioItem value="normal">
            {t('settings.window_mode_normal')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="compact">
            {t('settings.window_mode_compact')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="floating">
            {t('settings.window_mode_floating')}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
