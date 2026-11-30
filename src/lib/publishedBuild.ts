import { APP_VERSION, BUILD_TIME } from './version';

const releaseVersion = /^\d+\.\d+\.\d+$/;
const currentVersion = APP_VERSION.split('.').map(Number);

export async function hasNewerPublishedBuild(signal: AbortSignal): Promise<boolean> {
  const response = await fetch(`${import.meta.env.BASE_URL}build-info.json`, {
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (!response.ok) return false;
  const info: { version?: unknown; builtAt?: unknown } | null = await response.json();
  if (typeof info?.version !== 'string' || !releaseVersion.test(info.version) || typeof info.builtAt !== 'string') return false;

  const publishedAt = Date.parse(info.builtAt);
  if (!Number.isFinite(publishedAt)) return false;
  const difference = info.version.split('.').map((part, index) => Number(part) - currentVersion[index]).find(delta => delta !== 0);
  return difference === undefined ? publishedAt > Date.parse(BUILD_TIME) : difference > 0;
}
