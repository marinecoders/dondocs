import type { ClassificationLevel } from '@/lib/domainClassification';
import { CLASSIFICATION_LEVELS } from '@/lib/overallClassification';
import { resolveExportDeploymentPolicy, type PolicyResolution, type RuntimePolicyState } from '@/lib/exportDeploymentPolicy';

export interface ClassificationConfig {
  maxLevel: ClassificationLevel;
  allowedLevels: ClassificationLevel[];
  overrideDomain?: string;
  includeSubdomains?: boolean;
  overrideMessage?: string;
}

/** Build settings precede a matching runtime file. Scopes are exact hosts
 * unless VITE_CLASSIFICATION_INCLUDE_SUBDOMAINS or includeSubdomains is true.
 */
export function getClassificationConfigSync(): Partial<ClassificationConfig> | null {
  const env = import.meta.env;
  const maxLevel = env.VITE_CLASSIFICATION_MAX_LEVEL;
  const allowed = env.VITE_CLASSIFICATION_ALLOWED_LEVELS;
  const overrideDomain = env.VITE_CLASSIFICATION_OVERRIDE_DOMAIN;
  const overrideMessage = env.VITE_CLASSIFICATION_OVERRIDE_MESSAGE;
  const subdomains = env.VITE_CLASSIFICATION_INCLUDE_SUBDOMAINS;
  if ([maxLevel, allowed, overrideDomain, overrideMessage, subdomains].every(value => value === undefined)) return null;
  const maxIndex = CLASSIFICATION_LEVELS.indexOf(maxLevel as ClassificationLevel);
  return {
    maxLevel: maxLevel as ClassificationLevel,
    allowedLevels: allowed === undefined ? CLASSIFICATION_LEVELS.slice(0, maxIndex + 1) : allowed.split(',').map((value: string) => value.trim()) as ClassificationLevel[],
    ...(overrideDomain === undefined ? {} : { overrideDomain }),
    ...(overrideMessage === undefined ? {} : { overrideMessage }),
    ...(subdomains === undefined ? {} : { includeSubdomains: subdomains === 'true' ? true : subdomains === 'false' ? false : subdomains as unknown as boolean }),
  };
}

let runtime: RuntimePolicyState = { status: 'not-loaded' };
let loading: Promise<void> | undefined;
const runtimeListeners = new Set<() => void>();

export function getRuntimeDeploymentPolicyState(): RuntimePolicyState {
  return runtime;
}

export function subscribeToDeploymentPolicy(listener: () => void): () => void {
  runtimeListeners.add(listener);
  return () => { runtimeListeners.delete(listener); };
}

function setRuntimePolicy(state: RuntimePolicyState) {
  runtime = state;
  runtimeListeners.forEach(listener => listener());
}

async function loadRuntimePolicy(retry: boolean): Promise<void> {
  if (loading) return loading;
  if (!retry && runtime.status !== 'not-loaded') return;
  setRuntimePolicy({ status: 'loading' });
  loading = (async () => {
    try {
      const releaseQuery = __RELEASE_ID__ ? `&appRelease=${encodeURIComponent(__RELEASE_ID__)}` : '';
      const response = await fetch(`/classification.config.json?deployment-policy=runtime${releaseQuery}`, { cache: 'no-cache' });
      if (response.status === 404) setRuntimePolicy({ status: 'absent' });
      else if (!response.ok) setRuntimePolicy({ status: 'failed' });
      else {
        const config: unknown = await response.json();
        setRuntimePolicy(config === null ? { status: 'absent' } : { status: 'loaded', config });
      }
    } catch { setRuntimePolicy({ status: 'failed' }); }
  })();
  try { await loading; } finally { loading = undefined; }
}

/** A null runtime file explicitly selects domain defaults and is precached for offline use.
 * Missing files remain distinct from unresolved, malformed, and failed loads. */
export async function getExportDeploymentPolicy(hostname = window.location.hostname, retry = false): Promise<PolicyResolution> {
  const environment = getClassificationConfigSync();
  const initial = resolveExportDeploymentPolicy({ hostname, environment, runtime });
  if (initial.status === 'ready' && initial.policy.source === 'environment') return initial;
  await loadRuntimePolicy(retry);
  return resolveExportDeploymentPolicy({ hostname, environment, runtime });
}

/** Read the already loaded policy at an atomic delivery boundary without starting I/O. */
export function getExportDeploymentPolicySync(hostname = window.location.hostname): PolicyResolution {
  return resolveExportDeploymentPolicy({ hostname, environment: getClassificationConfigSync(), runtime });
}

/** Editor compatibility adapter. Typed policy errors currently fall back to domain settings. */
export async function getClassificationConfig(): Promise<ClassificationConfig | null> {
  const result = await getExportDeploymentPolicy();
  return result.status === 'ready' && result.policy.source !== 'domain' ? {
    maxLevel: result.policy.maxLevel, allowedLevels: [...result.policy.allowedLevels], overrideMessage: result.policy.message,
  } : null;
}
