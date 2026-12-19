import type { ReactNode } from 'react';
import {
  IconChevronDown,
  IconChevronRight,
  type Icon,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from './ui/collapsible';
import { cn } from '../lib/utils';

type SidebarSectionProps = {
  title: string;
  icon?: Icon;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  action?: ReactNode;
  children: ReactNode;
};

export function SidebarSection({
  title,
  icon: IconComponent,
  open,
  onOpenChange,
  action,
  children,
}: SidebarSectionProps) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="px-1">
      <div className="flex h-8 items-center">
        <CollapsibleTrigger
          className="flex h-full min-w-0 flex-1 items-center gap-1 rounded-md px-2 text-left text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={title}
        >
          <IconChevronRight
            aria-hidden
            className={cn(
              'size-3.5 shrink-0 transition-transform duration-200 ease-out motion-reduce:transition-none',
              open && 'rotate-90',
            )}
          />
          {IconComponent && (
            <IconComponent aria-hidden className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{title}</span>
        </CollapsibleTrigger>
        {action}
      </div>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}

type SidebarLoadMoreProps = {
  loading?: boolean;
  label: string;
  onClick: () => void;
};

export function SidebarLoadMore({
  loading,
  label,
  onClick,
}: SidebarLoadMoreProps) {
  const { t } = useTranslation();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-8 w-full justify-start gap-2 px-3 text-xs text-muted-foreground"
      disabled={loading}
      onClick={onClick}
    >
      <IconChevronDown aria-hidden className="size-3.5" />
      <span>{loading ? t('common.loading') : label}</span>
    </Button>
  );
}

export const SIDEBAR_PAGE_SIZE = 5;
