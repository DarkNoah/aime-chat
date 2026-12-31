import { Check, CircleAlert, LoaderCircle } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { FloatingAssistantStatus } from '@/types/app';

type AvatarProps = {
  src: string;
  status: FloatingAssistantStatus | 'tool';
  error?: string;
};

function StatusIcon({ status }: Pick<AvatarProps, 'status'>) {
  switch (status) {
    case 'tool':
    case 'submitted':
      return <LoaderCircle className="size-3.5 motion-safe:animate-spin" />;
    case 'streaming':
      return (
        <span className="floating-assistant-wave" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      );
    case 'error':
      return <CircleAlert className="size-3.5" strokeWidth={2.5} />;
    default:
      return <Check className="size-3.5" strokeWidth={3} />;
  }
}

export function FloatingAssistantAvatar({ src, status, error }: AvatarProps) {
  const { t } = useTranslation();
  const statusLabel = t(`floating_assistant.status.${status}`);
  // A native drag region would swallow the double-click. Track movement in
  // screen coordinates so moving the window doesn't move the grab point.
  const drag = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    windowX: number;
    windowY: number;
    moved: boolean;
  } | null>(null);

  const openNormalWindow = () => {
    window.electron.app
      .setWindowMode({ mode: 'normal', persist: false })
      .catch(() => undefined);
  };

  return (
    <div className="relative size-16 shrink-0">
      <button
        type="button"
        title={error}
        aria-label={t('floating_assistant.icon_label')}
        className="block size-full cursor-grab touch-none overflow-hidden rounded-full bg-background shadow-md outline-offset-2 select-none focus-visible:outline-2 active:cursor-grabbing motion-safe:transition-transform motion-safe:hover:scale-105 motion-safe:active:scale-100"
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            pointerId: event.pointerId,
            startX: event.screenX,
            startY: event.screenY,
            windowX: window.screenX,
            windowY: window.screenY,
            moved: false,
          };
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start || start.pointerId !== event.pointerId) return;
          const dx = event.screenX - start.startX;
          const dy = event.screenY - start.startY;
          if (!start.moved && Math.hypot(dx, dy) < 4) return;
          start.moved = true;
          window.electron.app.moveFloatingAssistant(
            start.windowX + dx,
            start.windowY + dy,
          );
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onDoubleClick={openNormalWindow}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (!event.repeat) openNormalWindow();
          }
        }}
      >
        <img
          src={src}
          alt=""
          className="pointer-events-none size-full object-cover"
          draggable={false}
        />
      </button>
      <span
        className="floating-assistant-status"
        data-status={status}
        role="status"
      >
        <span className="sr-only">{statusLabel}</span>
        <StatusIcon status={status} />
      </span>
      {error && (
        <span role="alert" className="sr-only">
          {error}
        </span>
      )}
    </div>
  );
}
