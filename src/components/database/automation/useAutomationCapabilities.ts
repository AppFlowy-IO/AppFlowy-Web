import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { ruleApi } from '@/application/services/js-services/http/automation-api';
import { configuredServerUrl, getServerInfoSnapshot, SERVER_INFO_LOADING, subscribeToServerInfo } from '@/utils/server-info';

import { ruleCapabilities, type Capabilities } from './model';

export function useAutomationCapabilities() {
  const { info, status } = useSyncExternalStore(subscribeToServerInfo, getServerInfoSnapshot, () => SERVER_INFO_LOADING);

  return useMemo(
    () => ({ ...ruleCapabilities(info), temporarilyUnavailable: status === 'loading' || status === 'unavailable' }),
    [info, status]
  );
}

// Keep an already open form mounted across a transient server-info refresh.
export function useEditorCapabilities() {
  const current = useAutomationCapabilities();
  const server = configuredServerUrl();
  const previous = useRef<{ server: string; caps: Capabilities }>();
  const waiting = current.temporarilyUnavailable;

  useEffect(() => {
    if (!waiting) previous.current = { server, caps: current };
  }, [waiting, current, server]);

  return { caps: waiting && previous.current?.server === server ? previous.current.caps : current, waiting };
}

export interface WebhookPolicy {
  state: 'allowed' | 'off' | 'failed' | 'loading';
  retry: () => void;
}

/** Read once when an editor opens. An unavailable policy leaves ordinary actions editable. */
export function useWebhookPolicy(workspace: string, readPolicy: boolean): WebhookPolicy {
  const [read, setRead] = useState<{ workspace: string; state: 'allowed' | 'off' | 'failed' }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!readPolicy) return;
    const controller = new AbortController();

    setRead(undefined);
    void ruleApi.workspaceWebhookPolicy(workspace, controller.signal).then(
      (policy) => {
        if (!controller.signal.aborted)
          setRead({ workspace, state: policy.disable_automation_webhooks === false ? 'allowed' : 'off' });
      },
      () => {
        if (!controller.signal.aborted) setRead({ workspace, state: 'failed' });
      }
    );
    return () => controller.abort();
  }, [workspace, readPolicy, attempt]);

  return {
    state: !readPolicy ? 'allowed' : read?.workspace === workspace ? read.state : 'loading',
    retry: () => setAttempt((n) => n + 1),
  };
}
