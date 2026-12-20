import type { Root } from 'hast';
import { visit } from 'unist-util-visit';
import { getFilePathsFromUriList } from '@/utils/clipboard-file-paths';

const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'svg',
  'bmp',
  'ico',
]);
const AUDIO_EXTENSIONS = new Set([
  'mp3',
  'wav',
  'ogg',
  'm4a',
  'flac',
  'aac',
  'opus',
]);
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'ogv', 'm4v']);

export type MarkdownFileTarget = {
  path: string;
  line?: number;
};

export type MarkdownMediaKind = 'image' | 'audio' | 'video' | 'file';

const splitFileLine = (
  value: string,
): { path: string; line?: number } | undefined => {
  const suffix = /:(\d+)$/.exec(value);
  if (!suffix) return { path: value };
  const line = Number(suffix[1]);
  const path = value.slice(0, suffix.index);
  if (path && Number.isSafeInteger(line) && line >= 1 && !/[/\\]$/.test(path)) {
    return { path, line };
  }
  return undefined;
};

const getRelativeFilePath = (href?: string): string | undefined => {
  if (!href || /^[\\/#?]/.test(href) || /[\0\r\n]/.test(href)) {
    return undefined;
  }
  try {
    const path = decodeURIComponent(href);
    // Check after decoding too, so encoded protocols cannot become file links.
    if (/^[\\/#?]/.test(path) || /[:\0\r\n]/.test(path)) return undefined;
    return path;
  } catch {
    return undefined;
  }
};

const resolveRelativeFilePath = (path: string, workspace: string) => {
  // Workspace is a native path, not a URL: preserve literal percent characters.
  const base = workspace.replace(/\\/g, '/');
  const root = base.match(/^(?:[A-Za-z]:\/|\/\/[^/]+\/[^/]+\/?|\/)/)?.[0];
  if (!root || /[\0\r\n]/.test(base)) return undefined;
  const segments: string[] = [];
  `${base.slice(root.length)}/${path.replace(/\\/g, '/')}`
    .split('/')
    .forEach((segment) => {
      if (segment === '..') segments.pop();
      else if (segment && segment !== '.') segments.push(segment);
    });
  return `${root.replace(/\/$/, '')}/${segments.join('/')}`;
};

const stripLineFromHref = (href: string): { href: string; line?: number } => {
  try {
    const decoded = decodeURIComponent(href);
    const target = splitFileLine(decoded);
    if (!target) return { href };
    if (target.line === undefined) return { href };
    // Keep the original encoding of the path portion when a line suffix is present.
    const encodedSuffix = href.match(/:(\d+)$/)?.[0];
    return {
      href: encodedSuffix ? href.slice(0, -encodedSuffix.length) : target.path,
      line: target.line,
    };
  } catch {
    return { href };
  }
};

export const getMarkdownFileExtension = (filePath: string): string => {
  const fileName = filePath.replaceAll('\\', '/').split('/').pop() || '';
  const extensionIndex = fileName.lastIndexOf('.');
  return extensionIndex > 0
    ? fileName.substring(extensionIndex + 1).toLowerCase()
    : '';
};

export const getMarkdownMediaKind = (
  source?: string,
): MarkdownMediaKind | undefined => {
  if (!source) return undefined;
  let pathname = source;
  try {
    if (/^https?:\/\//i.test(source) && URL.canParse(source)) {
      pathname = new URL(source).pathname;
    } else {
      pathname = decodeURIComponent(source.split(/[?#]/, 1)[0] ?? source);
    }
  } catch {
    pathname = source;
  }
  const extension = getMarkdownFileExtension(pathname);
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  if (AUDIO_EXTENSIONS.has(extension)) return 'audio';
  if (VIDEO_EXTENSIONS.has(extension)) return 'video';
  return extension ? 'file' : undefined;
};

export const getMarkdownFileTarget = (
  href?: string,
  workspace?: string,
): MarkdownFileTarget | undefined => {
  if (!href || /[\0\r\n]/.test(href)) return undefined;

  try {
    // Model-generated artifact links may prefix the local path with sandbox:.
    const localHref = href.replace(/^sandbox:/i, '');
    const { href: pathHref, line } = stripLineFromHref(localHref);
    let filePath: string | undefined;
    if (/^file:/i.test(pathHref)) {
      [filePath] = getFilePathsFromUriList(pathHref);
    } else if (
      (pathHref.startsWith('/') && !pathHref.startsWith('//')) ||
      /^[A-Za-z]:[\\/]/.test(pathHref) ||
      /^\\\\[^\\]+\\[^\\]+/.test(pathHref)
    ) {
      filePath = decodeURIComponent(pathHref);
    } else if (workspace) {
      // Keep using the original href for relative paths so sandbox:./file
      // cannot become a workspace file after the prefix is stripped.
      const relativeHref =
        line !== undefined ? stripLineFromHref(href).href : href;
      const relativePath = getRelativeFilePath(relativeHref);
      if (relativePath) {
        filePath = resolveRelativeFilePath(relativePath, workspace);
      }
    }

    if (!filePath || /[\0\r\n]/.test(filePath)) return undefined;
    return line !== undefined ? { path: filePath, line } : { path: filePath };
  } catch {
    return undefined;
  }
};

export const getMarkdownFilePath = (
  href?: string,
  workspace?: string,
): string | undefined => getMarkdownFileTarget(href, workspace)?.path;

export const isLocalMarkdownMediaSrc = (src?: string): boolean => {
  if (!src || /[\0\r\n]/.test(src)) return false;
  if (/^(?:https?:|data:|blob:)/i.test(src)) return false;
  return Boolean(
    getMarkdownFilePath(src) ||
    getRelativeFilePath(stripLineFromHref(src).href),
  );
};

// File links use the desktop file handler instead of browser navigation.
// Keep their children in the tree so harden still checks nested images.
export const rehypeLocalFileLinks = () => (tree: Root) => {
  visit(tree, 'element', (node) => {
    if (
      node.tagName === 'a' &&
      typeof node.properties.href === 'string' &&
      (getMarkdownFilePath(node.properties.href) ||
        getRelativeFilePath(stripLineFromHref(node.properties.href).href))
    ) {
      node.tagName = 'aime-file-link';
    }

    if (
      node.tagName === 'img' &&
      typeof node.properties.src === 'string' &&
      isLocalMarkdownMediaSrc(node.properties.src)
    ) {
      // Keep local media out of the default image URL pipeline so the
      // renderer can resolve workspace-relative paths and play audio/video.
      node.tagName = 'aime-file-media';
    }
  });
};
