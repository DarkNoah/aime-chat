import { DownloadIcon } from 'lucide-react';
import {
  useContext,
  useEffect,
  useState,
  type DetailedHTMLProps,
  type ImgHTMLAttributes,
} from 'react';
import type { ExtraProps } from 'react-markdown';
import { useTranslation } from 'react-i18next';
import { PhotoProvider, PhotoView } from 'react-photo-view';
import { FileIcon } from '@/renderer/components/file-icon';
import { LocalFileActions } from '@/renderer/components/chat-ui/tool-message/local-file-actions';
import {
  getFileExtension,
  toFileUrl,
} from '@/renderer/components/chat-ui/chat-filesystem/file-workspace-utils';
import { isFileWithinDirectory } from '@/renderer/components/chat-ui/chat-filesystem/file-preview-path';
import { isSupportedModelFile } from '@/renderer/components/model-viewer/formats';
import { GlobalContext } from '@/renderer/hooks/use-global';
import { cn } from '@/renderer/lib/utils';
import type { FileInfo } from '@/types/common';
import { MarkdownLinkContext } from './link';
import { getMarkdownFilePath, getMarkdownMediaKind } from './local-file-link';
import { openMarkdownFile } from './open-markdown-file';

type MediaProps = DetailedHTMLProps<
  ImgHTMLAttributes<HTMLImageElement>,
  HTMLImageElement
> &
  ExtraProps;

function fileNameFromPath(filePath: string) {
  return filePath.replaceAll('\\', '/').split('/').pop() || filePath;
}

export function MarkdownFileMedia({
  node,
  className,
  src,
  alt,
  title,
  ...props
}: MediaProps) {
  const { workspace, threadId } = useContext(MarkdownLinkContext);
  const compact =
    useContext(GlobalContext)?.appInfo?.windowMode?.current === 'compact';
  const { t } = useTranslation();
  const filePath =
    typeof src === 'string' ? getMarkdownFilePath(src, workspace) : undefined;
  const [file, setFile] = useState<FileInfo | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!filePath) {
      setFile(null);
      setMissing(true);
      return undefined;
    }
    let cancelled = false;
    setMissing(false);
    window.electron.app
      .getFileInfo(filePath)
      .then((info) => {
        if (cancelled) return undefined;
        setFile(info);
        setMissing(!info?.isExist);
        return undefined;
      })
      .catch(() => {
        if (!cancelled) {
          setFile(null);
          setMissing(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  if (!filePath) return <span>{alt}</span>;

  const fileUrl = toFileUrl(filePath);
  const fileName = file?.name || fileNameFromPath(filePath);
  const kindFromMime = (() => {
    if (file?.mimeType?.startsWith('image/')) return 'image';
    if (file?.mimeType?.startsWith('audio/')) return 'audio';
    if (file?.mimeType?.startsWith('video/')) return 'video';
    return 'file';
  })();
  const kind = getMarkdownMediaKind(filePath) ?? kindFromMime;
  const label = alt || fileName;
  const canOpenInFilesystem = Boolean(
    threadId &&
    workspace &&
    !compact &&
    isFileWithinDirectory(filePath, workspace),
  );
  const openFile = () => {
    openMarkdownFile(filePath, { threadId, workspace, compact }).catch(
      () => undefined,
    );
  };

  if (missing) {
    return (
      <span className="my-2 block text-sm text-muted-foreground">{label}</span>
    );
  }

  if (kind === 'image') {
    return (
      <PhotoProvider>
        <span
          className="group relative my-2 inline-block max-w-full"
          data-streamdown="image-wrapper"
          data-markdown-file={filePath}
        >
          <PhotoView src={fileUrl}>
            {/** biome-ignore lint/performance/noImgElement: "local markdown media" */}
            <img
              alt={label}
              className={cn(
                'max-h-[60vh] max-w-full cursor-zoom-in rounded-lg object-contain',
                className,
              )}
              data-streamdown="image"
              src={fileUrl}
              title={title}
              {...props}
            />
          </PhotoView>
        </span>
      </PhotoProvider>
    );
  }

  if (kind === 'audio') {
    return (
      <span
        className={cn(
          'my-2 block max-w-md overflow-hidden rounded-lg border bg-card',
          className,
        )}
        data-markdown-file={filePath}
      >
        <span className="flex min-w-0 items-center gap-1 border-b px-3 py-1.5">
          <button
            type="button"
            className="min-w-0 flex-1 truncate py-1 text-left text-sm font-medium hover:underline"
            title={filePath}
            onClick={openFile}
          >
            {label}
          </button>
          <LocalFileActions
            fileName={fileName}
            onOpenInFilesystem={canOpenInFilesystem ? openFile : undefined}
            onShowInExplorer={() => window.electron.app.openPath(filePath)}
          />
        </span>
        {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
        <audio src={fileUrl} controls className="my-3 w-full px-3" />
      </span>
    );
  }

  if (kind === 'video') {
    return (
      <span
        className={cn(
          'my-2 block max-w-xl overflow-hidden rounded-lg border bg-card',
          className,
        )}
        data-markdown-file={filePath}
      >
        <span className="flex min-w-0 items-center gap-1 border-b px-3 py-1.5">
          <button
            type="button"
            className="min-w-0 flex-1 truncate py-1 text-left text-sm font-medium hover:underline"
            title={filePath}
            onClick={openFile}
          >
            {label}
          </button>
          <LocalFileActions
            fileName={fileName}
            onOpenInFilesystem={canOpenInFilesystem ? openFile : undefined}
            onShowInExplorer={() => window.electron.app.openPath(filePath)}
          />
        </span>
        {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
        <video
          src={fileUrl}
          controls
          playsInline
          className="max-h-80 w-full bg-black"
        />
      </span>
    );
  }

  if (isSupportedModelFile(getFileExtension(filePath))) {
    return (
      <span
        className={cn(
          'my-2 flex max-w-md items-center gap-2 rounded-lg border bg-card p-2',
          className,
        )}
        data-markdown-file={filePath}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          title={filePath}
          onClick={openFile}
        >
          <FileIcon filePath={filePath} className="size-8 shrink-0" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{label}</span>
            {label !== fileName && (
              <span className="block truncate text-xs text-muted-foreground">
                {fileName}
              </span>
            )}
          </span>
        </button>
        <LocalFileActions
          fileName={fileName}
          onOpenInFilesystem={canOpenInFilesystem ? openFile : undefined}
          onShowInExplorer={() => window.electron.app.openPath(filePath)}
        />
      </span>
    );
  }

  return (
    <span
      className={cn(
        'my-2 flex max-w-md items-center gap-2 rounded-lg border bg-card p-2',
        className,
      )}
      data-markdown-file={filePath}
    >
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
        title={title ?? filePath}
        aria-label={`${t('chat.preview_file')}: ${fileName}`}
        onClick={openFile}
      >
        <FileIcon filePath={filePath} className="size-8 shrink-0" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{label}</span>
          {label !== fileName && (
            <span className="block truncate text-xs text-muted-foreground">
              {fileName}
            </span>
          )}
        </span>
      </button>
      <a
        href={fileUrl}
        download={fileName}
        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
        aria-label={`${t('chat.preview_file')}: ${fileName}`}
        title={fileName}
      >
        <DownloadIcon className="size-4" />
      </a>
      <LocalFileActions
        fileName={fileName}
        onOpenInFilesystem={canOpenInFilesystem ? openFile : undefined}
        onShowInExplorer={() => window.electron.app.openPath(filePath)}
      />
    </span>
  );
}
