'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Webhook } from 'lucide-react';
import { apiErrorMessage, apiFetch } from '@/lib/api';
import { AlertEvent, Paginated, Watch } from './monitor-types';

export function AlertPanel({ watch, liveAlerts }: { watch?: Watch; liveAlerts: AlertEvent[] }) {
  const [history, setHistory] = useState<AlertEvent[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [resendingIds, setResendingIds] = useState<Record<string, boolean>>({});
  const [resendErrors, setResendErrors] = useState<Record<string, string>>({});
  const [webhookOpen, setWebhookOpen] = useState(false);
  const historyReqRef = useRef(0);
  const watchId = watch?.id;

  const loadHistory = useCallback(async (id: string) => {
    const reqId = ++historyReqRef.current;
    setHistoryError(null);
    try {
      const page = await apiFetch<Paginated<AlertEvent>>(`/monitor/watches/${id}/alerts?limit=50`);
      if (historyReqRef.current === reqId) {
        setHistory(page.items);
      }
    } catch (reason) {
      if (historyReqRef.current === reqId) {
        setHistoryError(apiErrorMessage(reason, 'Failed to load alert history'));
      }
    }
  }, []);

  useEffect(() => {
    historyReqRef.current += 1;
    setHistory([]);
    setHistoryError(null);
    setResendErrors({});
    if (!watchId) return;
    void loadHistory(watchId);
  }, [watchId, loadHistory]);

  const alerts = useMemo(() => {
    const byId = new Map<string, AlertEvent>();
    [...liveAlerts, ...history].forEach((alert) => byId.set(alert.id, alert));
    return Array.from(byId.values()).sort(
      (left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime(),
    );
  }, [history, liveAlerts]);

  if (!watch) return <div className="border-t border-border" />;

  const resend = async (alert: AlertEvent) => {
    if (resendingIds[alert.id]) return;
    setResendingIds((current) => ({ ...current, [alert.id]: true }));
    setResendErrors((current) => {
      const next = { ...current };
      delete next[alert.id];
      return next;
    });
    try {
      const updated = await apiFetch<AlertEvent>(
        `/monitor/watches/${watch.id}/alerts/${alert.id}/resend`,
        { method: 'POST' },
      );
      setHistory((current) => [updated, ...current.filter((item) => item.id !== updated.id)]);
    } catch (reason) {
      setResendErrors((current) => ({
        ...current,
        [alert.id]: apiErrorMessage(reason, 'Failed to resend alert'),
      }));
    } finally {
      setResendingIds((current) => {
        const next = { ...current };
        delete next[alert.id];
        return next;
      });
    }
  };

  return (
    <section className="relative z-[60] min-h-0 overflow-y-auto bg-card p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold">Fired alerts</h3>
          <p className="text-xs text-muted-foreground">Payload and delivery status</p>
        </div>
        <button
          type="button"
          onClick={() => setWebhookOpen((current) => !current)}
          className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs"
        >
          <Webhook className="h-3.5 w-3.5" /> Webhook
        </button>
      </div>

      {webhookOpen && <WebhookForm onSaved={() => setWebhookOpen(false)} />}

      {historyError && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <span>{historyError}</span>
          <button
            type="button"
            onClick={() => void loadHistory(watch.id)}
            className="shrink-0 underline"
          >
            Retry
          </button>
        </div>
      )}

      <div className="space-y-2">
        {alerts.map((alert) => (
          <div
            key={alert.id}
            className="flex items-start gap-3 rounded-md border border-border p-3"
          >
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex items-center gap-2">
                <Status status={alert.deliveryStatus} />
                <time className="text-[11px] text-muted-foreground">
                  {new Date(alert.createdAt).toLocaleString()}
                </time>
              </div>
              <pre className="max-h-16 overflow-hidden whitespace-pre-wrap break-all text-[11px] text-muted-foreground">
                {JSON.stringify(alert.payload, null, 2)}
              </pre>
            </div>
            <div className="flex flex-col items-end gap-1">
              <button
                type="button"
                disabled={Boolean(resendingIds[alert.id])}
                onClick={() => void resend(alert)}
                className="inline-flex items-center gap-1 text-xs text-primary disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${resendingIds[alert.id] ? 'animate-spin' : ''}`}
                />{' '}
                {resendingIds[alert.id] ? 'Sending…' : 'Re-send'}
              </button>
              {resendErrors[alert.id] && (
                <span className="max-w-[160px] text-right text-[10px] text-destructive">
                  {resendErrors[alert.id]}
                </span>
              )}
            </div>
          </div>
        ))}
        {alerts.length === 0 && (
          <p className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">
            No alert rules have fired for this watch.
          </p>
        )}
      </div>
    </section>
  );
}

function WebhookForm({ onSaved }: { onSaved: () => void }) {
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await apiFetch('/monitor/webhook', {
        method: 'POST',
        body: JSON.stringify({ url, secret }),
      });
      onSaved();
    } catch (reason) {
      setError(apiErrorMessage(reason, 'Failed to save webhook'));
    }
  };

  return (
    <form
      onSubmit={submit}
      className="mb-3 grid gap-2 rounded-md border border-border bg-muted/20 p-3 md:grid-cols-[1fr_1fr_auto]"
    >
      <input
        type="url"
        value={url}
        onChange={(event) => setUrl(event.target.value)}
        placeholder="https://example.com/hooks/stellar"
        className="rounded-md border border-border bg-background px-2 py-1.5 text-xs"
        required
      />
      <input
        type="password"
        value={secret}
        onChange={(event) => setSecret(event.target.value)}
        placeholder="HMAC secret, at least 16 characters"
        className="rounded-md border border-border bg-background px-2 py-1.5 text-xs"
        minLength={16}
        required
      />
      <button
        type="submit"
        className="rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground"
      >
        Save
      </button>
      {error && <p className="text-xs text-destructive md:col-span-3">{error}</p>}
    </form>
  );
}

function Status({ status }: { status: AlertEvent['deliveryStatus'] }) {
  const color =
    status === 'delivered'
      ? 'bg-emerald-500/15 text-emerald-600'
      : status === 'failed'
        ? 'bg-red-500/15 text-red-600'
        : 'bg-amber-500/15 text-amber-600';
  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] capitalize ${color}`}>{status}</span>
  );
}
