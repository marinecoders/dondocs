import { useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  getClassificationConfigSync,
  getExportDeploymentPolicy,
  getRuntimeDeploymentPolicyState,
  subscribeToDeploymentPolicy,
} from '@/config/classification';
import { getCurrentDomain, type ClassificationLevel } from '@/lib/domainClassification';
import { resolveExportDeploymentPolicy } from '@/lib/exportDeploymentPolicy';

const UNCLASSIFIED_ONLY: readonly ClassificationLevel[] = ['unclassified'];

export function useClassificationPolicy() {
  const runtime = useSyncExternalStore(subscribeToDeploymentPolicy, getRuntimeDeploymentPolicyState);
  useEffect(() => { void getExportDeploymentPolicy(); }, []);
  return useMemo(() => {
    const resolution = resolveExportDeploymentPolicy({
      hostname: getCurrentDomain(),
      environment: getClassificationConfigSync(),
      runtime,
    });
    if (resolution.status === 'ready') {
      return {
        status: resolution.status,
        allowedLevels: resolution.policy.allowedLevels,
        message: resolution.policy.message,
      };
    }
    return { status: resolution.status, allowedLevels: UNCLASSIFIED_ONLY, message: resolution.message };
  }, [runtime]);
}
