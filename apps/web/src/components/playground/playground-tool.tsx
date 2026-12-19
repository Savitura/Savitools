'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ToolEmptyState } from '@/components/tools/tool-empty-state';
import { ApiSelector } from './api-selector';
import { CopyCurlButton } from './copy-curl-button';
import { EndpointBrowser } from './endpoint-browser';
import { KeyManager } from './key-manager';
import { RequestBuilder } from './request-builder';
import { RequestHistory } from './request-history';
import { ResponsePanel } from './response-panel';
import {
  fetchPlaygroundSpec,
  proxyPlaygroundRequest,
  type PlaygroundProvider,
  type PlaygroundProxyResult,
} from '@/lib/api';
import {
  formatPlaygroundCopy,
  resolvePlaygroundCopy,
  type PlaygroundCopy,
} from '@/lib/playground-copy';

interface Endpoint {
  method: string;
  path: string;
  summary: string;
  operationId?: string;
  parameters?: Array<{
    name: string;
    in: string;
    required?: boolean;
    schema?: { type?: string };
    description?: string;
  }>;
  requestBody?: {
    content?: Record<string, { schema?: Record<string, unknown> }>;
  };
}

interface HistoryEntry {
  method: string;
  path: string;
  status: number | null;
  latencyMs: number;
  timestamp: number;
  provider: PlaygroundProvider;
  endpoint: Endpoint;
}

interface PlaygroundToolProps {
  /** Locale copy for navigation and status text (#781); English when omitted. */
  copy?: Partial<PlaygroundCopy>;
}

export function PlaygroundTool({ copy: localeCopy }: PlaygroundToolProps = {}) {
  const copy = resolvePlaygroundCopy(localeCopy);
  const [selectedProvider, setSelectedProvider] = useState<PlaygroundProvider>('fluxa');
  const [spec, setSpec] = useState<Record<string, unknown> | null>(null);
  const [specLoading, setSpecLoading] = useState(false);
  const [specError, setSpecError] = useState<string | null>(null);

  const [selectedEndpoint, setSelectedEndpoint] = useState<Endpoint | null>(null);
  const [useAuth, setUseAuth] = useState(true);
  const [requestLoading, setRequestLoading] = useState(false);
  const [response, setResponse] = useState<PlaygroundProxyResult | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  // Monotonic counters guard against out-of-order async responses (Issues 741, 742).
  const specRequestIdRef = useRef(0);
  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  // A history selection for another provider is applied once that provider's
  // spec finishes loading (Issue 743).
  const pendingSelectionRef = useRef<{ provider: PlaygroundProvider; endpoint: Endpoint } | null>(
    null,
  );

  const cancelInFlightRequest = useCallback(() => {
    requestIdRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setRequestLoading(false);
  }, []);

  useEffect(() => {
    return () => {
      specRequestIdRef.current += 1;
      requestIdRef.current += 1;
      abortControllerRef.current?.abort();
    };
  }, []);

  const loadSpec = useCallback(async (p: PlaygroundProvider) => {
    const requestId = ++specRequestIdRef.current;
    setSpecLoading(true);
    setSpecError(null);
    setSpec(null);
    setSelectedEndpoint(null);
    setResponse(null);
    setRequestError(null);

    try {
      const result = await fetchPlaygroundSpec(p);
      if (requestId !== specRequestIdRef.current) return;
      setSpec(result.spec);

      const pending = pendingSelectionRef.current;
      if (pending && pending.provider === p) {
        pendingSelectionRef.current = null;
        setSelectedEndpoint(pending.endpoint);
      }
    } catch (err) {
      if (requestId !== specRequestIdRef.current) return;
      setSpecError(err instanceof Error ? err.message : 'Failed to load API spec');
    } finally {
      if (requestId === specRequestIdRef.current) {
        setSpecLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadSpec(selectedProvider);
  }, [selectedProvider, loadSpec]);

  const handleSelectEndpoint = (endpoint: Endpoint) => {
    cancelInFlightRequest();
    pendingSelectionRef.current = null;
    setSelectedEndpoint(endpoint);
    setResponse(null);
    setRequestError(null);
  };

  const handleSend = async (config: {
    pathParams: Record<string, string>;
    queryParams: Record<string, string>;
    body: string;
    headers: Record<string, string>;
  }) => {
    if (!selectedEndpoint) return;

    // Cancel any request that was started from another endpoint/provider
    // before sending this one (Issue 742).
    cancelInFlightRequest();

    const endpoint = selectedEndpoint;
    const provider = selectedProvider;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const requestId = ++requestIdRef.current;

    setRequestLoading(true);
    setResponse(null);
    setRequestError(null);

    let resolvedPath = endpoint.path;
    for (const [key, value] of Object.entries(config.pathParams)) {
      resolvedPath = resolvedPath.replace(`{${key}}`, value);
    }

    let parsedBody: unknown;
    if (config.body && endpoint.method !== 'GET' && endpoint.method !== 'HEAD') {
      try {
        parsedBody = JSON.parse(config.body);
      } catch {
        if (requestId === requestIdRef.current) {
          abortControllerRef.current = null;
          setRequestError('Invalid JSON in request body');
          setRequestLoading(false);
        }
        return;
      }
    }

    try {
      const result = await proxyPlaygroundRequest(
        {
          provider,
          method: endpoint.method,
          path: resolvedPath,
          query: Object.keys(config.queryParams).length > 0 ? config.queryParams : undefined,
          body: parsedBody,
          headers: Object.keys(config.headers).length > 0 ? config.headers : undefined,
        },
        controller.signal,
      );

      // Completed requests still belong in history even if the user has since
      // switched endpoints; only the visible response is scoped to the active
      // request (Issue 742).
      setHistory((prev) => {
        const entry: HistoryEntry = {
          method: endpoint.method,
          path: resolvedPath,
          status: result.status,
          latencyMs: result.latencyMs,
          timestamp: Date.now(),
          provider,
          endpoint,
        };
        return [entry, ...prev].slice(0, 10);
      });

      if (requestId !== requestIdRef.current) return;
      setResponse(result);
    } catch (err) {
      // Aborted requests (endpoint/provider switch or superseded send) must
      // not surface an error on whatever is selected now.
      if (controller.signal.aborted) return;

      const message = err instanceof Error ? err.message : 'Request failed';

      setHistory((prev) => {
        const entry: HistoryEntry = {
          method: endpoint.method,
          path: resolvedPath,
          status: null,
          latencyMs: 0,
          timestamp: Date.now(),
          provider,
          endpoint,
        };
        return [entry, ...prev].slice(0, 10);
      });

      if (requestId !== requestIdRef.current) return;
      setRequestError(message);
    } finally {
      if (requestId === requestIdRef.current) {
        abortControllerRef.current = null;
        setRequestLoading(false);
      }
    }
  };

  const handleProviderChange = (p: PlaygroundProvider) => {
    if (p === selectedProvider) return;
    pendingSelectionRef.current = null;
    cancelInFlightRequest();
    // Invalidate any in-flight spec request and clear the previous provider's
    // spec before the effect loads the new one so its endpoint list is never
    // rendered under the new provider (Issue 741).
    specRequestIdRef.current += 1;
    setSpec(null);
    setSpecLoading(true);
    setSpecError(null);
    setSelectedEndpoint(null);
    setResponse(null);
    setRequestError(null);
    setSelectedProvider(p);
  };

  if (!spec && specLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-sm text-muted-foreground">{copy.loadingSpec}</p>
      </div>
    );
  }

  if (specError && !spec) {
    return (
      <ToolEmptyState
        message={formatPlaygroundCopy(copy.loadFailed, {
          provider: selectedProvider === 'fluxa' ? 'Fluxa' : 'CrowdPay',
          error: specError,
        })}
        exampleLabel={copy.retry}
        onExample={() => void loadSpec(selectedProvider)}
      />
    );
  }
  const providerLabel = selectedProvider === 'fluxa' ? 'Fluxa' : 'CrowdPay';

  // The provider switch and key manager stay mounted while a spec is pending or
  // has failed, so the user can move to another provider (or retry) without
  // leaving the page (#785).
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <ApiSelector
          selected={selectedProvider}
          onSelect={handleProviderChange}
          className="flex-1 min-w-0"
        />
        <KeyManager provider={selectedProvider} className="self-start sm:self-auto" />
      </div>

      {!spec && specLoading && (
        <div role="status" aria-live="polite" className="flex items-center justify-center py-16">
          <p className="text-sm text-muted-foreground">Loading API specification…</p>
        </div>
      )}

      {!spec && !specLoading && specError && (
        <div role="alert">
          <ToolEmptyState
            message={`Failed to load the ${providerLabel} API specification. ${specError}`}
            exampleLabel="Retry"
            onExample={() => void loadSpec(selectedProvider)}
          />
        </div>
      )}

      {spec && (
        <div className="flex flex-col gap-4 lg:flex-row lg:min-h-[500px]">
          <EndpointBrowser
            spec={spec}
            selectedEndpoint={selectedEndpoint}
            onSelect={handleSelectEndpoint}
            className="w-full lg:w-64 lg:shrink-0 rounded-lg border border-border p-3"
          />

          <div className="flex-1 space-y-4 min-w-0">
            {selectedEndpoint ? (
              <>
                <div className="rounded-lg border border-border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <p className="text-xs text-muted-foreground">{selectedEndpoint.summary}</p>
                    <CopyCurlButton
                      method={selectedEndpoint.method}
                      path={selectedEndpoint.path}
                      body=""
                      useAuth={useAuth}
                      provider={selectedProvider}
                    />
                  </div>
                  <RequestBuilder
                    key={`${selectedProvider}:${selectedEndpoint.method}:${selectedEndpoint.path}`}
                    method={selectedEndpoint.method}
                    path={selectedEndpoint.path}
                    parameters={selectedEndpoint.parameters}
                    hasBody={!!selectedEndpoint.requestBody}
                    useAuth={useAuth}
                    onUseAuthChange={setUseAuth}
                    onSend={(config) => void handleSend(config)}
                    loading={requestLoading}
                  />
                </div>

                <ResponsePanel response={response} error={requestError} />
              </>
            ) : (
              <div className="flex items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 py-16">
                <p className="text-sm text-muted-foreground">{copy.selectEndpoint}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {history.length > 0 && (
        <div className="rounded-lg border border-border p-3">
          <RequestHistory
            history={history}
            onSelect={(entry) => {
              cancelInFlightRequest();
              setResponse(null);
              setRequestError(null);

              if (entry.provider === selectedProvider) {
                pendingSelectionRef.current = null;
                setSelectedEndpoint(entry.endpoint);
                return;
              }

              // Selecting a request from the other provider restores its
              // provider and operation once that spec loads; it never sends
              // the request or restores draft/secret values (Issue 743).
              pendingSelectionRef.current = { provider: entry.provider, endpoint: entry.endpoint };
              specRequestIdRef.current += 1;
              setSpec(null);
              setSpecLoading(true);
              setSpecError(null);
              setSelectedEndpoint(null);
              setSelectedProvider(entry.provider);
            }}
          />
        </div>
      )}
    </div>
  );
}
