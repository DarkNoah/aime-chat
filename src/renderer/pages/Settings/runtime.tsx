import { Badge } from '@/renderer/components/ui/badge';
import { Button } from '@/renderer/components/ui/button';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from '@/renderer/components/ui/item';
import { Spinner } from '@/renderer/components/ui/spinner';
import { useHeader } from '@/renderer/hooks/use-title';
import {
  IconBox,
  IconBrandNodejs,
  IconBrandSpeedtest,
  IconCheck,
  IconDownload,
  IconFolder,
  IconMicrophone,
  IconChevronDown,
  IconRefresh,
  IconTrash,
} from '@tabler/icons-react';
import { ComponentType, ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { RuntimeInfo } from '@/types/app';
import { ScrollArea } from '@/renderer/components/ui/scroll-area';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/renderer/components/ui/collapsible';
import RuntimeMigration from './runtime-migration';

type RuntimeKey = keyof RuntimeInfo;

interface RuntimeDef {
  key: RuntimeKey;
  label: string;
  descKey: string;
  icon: ComponentType<{ className?: string }>;
  /** tailwind color classes for the icon container */
  iconClass: string;
  canUninstall: boolean;
}

const RUNTIME_DEFS: RuntimeDef[] = [
  {
    key: 'uv',
    label: 'UV',
    descKey: 'settings.runtime_page.desc_uv',
    icon: IconBox,
    iconClass: 'bg-purple-500/10 text-purple-500',
    canUninstall: true,
  },
  {
    key: 'node',
    label: 'Node.js',
    descKey: 'settings.runtime_page.desc_node',
    icon: IconBrandNodejs,
    iconClass: 'bg-green-600/10 text-green-600',
    canUninstall: false,
  },
  {
    key: 'bun',
    label: 'Bun',
    descKey: 'settings.runtime_page.desc_bun',
    icon: IconBrandSpeedtest,
    iconClass: 'bg-amber-500/10 text-amber-500',
    canUninstall: true,
  },
  {
    key: 'qwenAudio',
    label: 'QwenAudio',
    descKey: 'settings.runtime_page.desc_qwenAudio',
    icon: IconMicrophone,
    iconClass: 'bg-pink-500/10 text-pink-500',
    canUninstall: true,
  },
];

function Runtime() {
  const { setTitle } = useHeader();
  const { t } = useTranslation();
  setTitle(t('settings.runtime'));

  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInfo | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [pending, setPending] = useState<
    Partial<Record<RuntimeKey, 'install' | 'uninstall'>>
  >({});

  const getRuntimeInfo = async () => {
    const data = await window.electron.app.getRuntimeInfo(true);
    setRuntimeInfo(data);
  };

  useEffect(() => {
    getRuntimeInfo();
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await getRuntimeInfo();
    } finally {
      setRefreshing(false);
    }
  };

  const handleInstallRuntime = async (pkg: RuntimeKey) => {
    setPending((prev) => ({ ...prev, [pkg]: 'install' }));
    try {
      await window.electron.app.installRuntime(pkg);
    } catch (err) {
      toast.error(`Failed to install ${pkg} runtime.`);
    } finally {
      await getRuntimeInfo();
      setPending((prev) => ({ ...prev, [pkg]: undefined }));
    }
  };

  const handleUninstallRuntime = async (pkg: RuntimeKey) => {
    setPending((prev) => ({ ...prev, [pkg]: 'uninstall' }));
    try {
      await window.electron.app.uninstallRuntime(pkg);
    } catch (err) {
      toast.error(`Failed to uninstall ${pkg} runtime.`);
    } finally {
      await getRuntimeInfo();
      setPending((prev) => ({ ...prev, [pkg]: undefined }));
    }
  };

  const renderVersionBadges = (key: RuntimeKey) => {
    const badges: ReactNode[] = [];
    const info = runtimeInfo?.[key] as any;
    if (!info) return badges;

    if (info.version) {
      badges.push(
        <Badge key="version" variant="secondary">
          {info.version}
        </Badge>,
      );
    }
    if (key === 'node' && info.npmVersion) {
      badges.push(
        <Badge key="npm" variant="secondary">
          npm {info.npmVersion}
        </Badge>,
      );
    }
    if (key === 'uv' && info.pythonRuntime?.installed) {
      if (info.pythonRuntime.pythonVersion) {
        badges.push(
          <Badge key="python" variant="secondary">
            Python {info.pythonRuntime.pythonVersion}
          </Badge>,
        );
      }
      if (info.pythonRuntime.pipVersion) {
        badges.push(
          <Badge key="pip" variant="secondary">
            pip {info.pythonRuntime.pipVersion}
          </Badge>,
        );
      }
    }
    return badges;
  };

  const renderUVPackageCache = () => {
    const packages = runtimeInfo?.uv?.packageCache?.packages ?? [];
    const installed = runtimeInfo?.uv?.status === 'installed';
    if (!installed && packages.length === 0) return null;

    if (packages.length === 0) {
      return (
        <p className="text-xs text-muted-foreground">
          {t('settings.runtime_page.offline_cache_empty')}
        </p>
      );
    }

    return (
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="group h-auto justify-start gap-1.5 px-0 text-muted-foreground hover:text-foreground"
            aria-label={t('settings.runtime_page.offline_cache_expand')}
          >
            <IconChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
            <span>
              {t('settings.runtime_page.offline_cache')}
              {' · '}
              {t('settings.runtime_page.offline_cache_count', {
                count: packages.length,
              })}
            </span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {packages.map((pkg) => (
              <Badge key={pkg.name} variant="outline">
                {pkg.version ? `${pkg.name} ${pkg.version}` : pkg.name}
              </Badge>
            ))}
          </div>
        </CollapsibleContent>
      </Collapsible>
    );
  };

  const renderActions = (def: RuntimeDef, status?: string) => {
    const action = pending[def.key];

    if (action === 'uninstall') {
      return (
        <Button disabled size="sm" variant="ghost">
          <Spinner className="size-4" />
          {t('settings.runtime_page.uninstalling')}
        </Button>
      );
    }

    if (action === 'install' || status === 'installing') {
      return (
        <Button disabled size="sm">
          <Spinner className="size-4" />
          {t('settings.runtime_page.installing')}
        </Button>
      );
    }

    if (status === 'installed') {
      return (
        <>
          <Badge className="bg-green-500/10 text-green-600 hover:bg-green-500/20">
            <IconCheck className="size-3.5" />
            {t('settings.runtime_page.installed')}
          </Badge>
          {def.canUninstall && (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={() => handleUninstallRuntime(def.key)}
              disabled={migrating}
            >
              <IconTrash className="size-4" />
              {t('settings.runtime_page.uninstall')}
            </Button>
          )}
        </>
      );
    }

    return (
      <Button
        size="sm"
        onClick={() => handleInstallRuntime(def.key)}
        disabled={migrating}
      >
        <IconDownload className="size-4" />
        {t('settings.runtime_page.install')}
      </Button>
    );
  };

  return (
    <ScrollArea className="h-full">
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">
              {t('settings.runtime_page.title')}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t('settings.runtime_page.subtitle')}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            disabled={refreshing || migrating}
          >
            {refreshing ? (
              <Spinner className="size-4" />
            ) : (
              <IconRefresh className="size-4" />
            )}
            {t('settings.runtime_page.refresh')}
          </Button>
        </div>

        <RuntimeMigration
          busy={
            refreshing ||
            Object.values(pending).some(Boolean) ||
            Object.values(runtimeInfo || {}).some(
              (info) => info?.status === 'installing',
            )
          }
          onBusyChange={setMigrating}
        />

        <div className="flex flex-col gap-2">
          {RUNTIME_DEFS.map((def) => {
            const info = runtimeInfo?.[def.key] as
              | { status?: string; path?: string }
              | undefined;
            const status = info?.status;
            const Icon = def.icon;

            return (
              <Item
                key={def.key}
                variant="outline"
                className="rounded-lg items-start"
              >
                <div
                  className={`flex items-center justify-center w-10 h-10 rounded-lg shrink-0 ${def.iconClass}`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <ItemContent className="min-w-0">
                  <ItemTitle className="flex flex-wrap items-center gap-1.5">
                    {def.label}
                    {renderVersionBadges(def.key)}
                  </ItemTitle>
                  <ItemDescription className="truncate">
                    {t(def.descKey)}
                  </ItemDescription>
                  {def.key === 'uv' && renderUVPackageCache()}
                  {info?.path && (
                    <Button
                      variant="link"
                      size="sm"
                      className="h-auto justify-start p-0 text-muted-foreground"
                      onClick={() => window.electron.app.openPath(info.path!)}
                    >
                      <IconFolder className="size-3.5" />
                      <span className="truncate">{info.path}</span>
                    </Button>
                  )}
                </ItemContent>
                <ItemActions>{renderActions(def, status)}</ItemActions>
              </Item>
            );
          })}
        </div>
      </div>
    </ScrollArea>
  );
}

export default Runtime;
