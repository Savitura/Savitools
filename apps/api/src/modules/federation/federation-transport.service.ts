import { BadGatewayException, BadRequestException, Injectable } from '@nestjs/common';
import { assertPublicHostname, MAX_SAFE_REDIRECTS } from '../../common/ssrf-guard';

const FETCH_TIMEOUT = 15_000;

export class RequestTimeoutError extends Error {
  constructor(message = 'Request timed out') {
    super(message);
    this.name = 'RequestTimeoutError';
  }
}

function createRequestSignal(
  timeoutMs: number,
  parentSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void; isTimeout: () => boolean } {
  const timeoutController = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    timeoutController.abort(new RequestTimeoutError());
  }, timeoutMs);

  const signal = parentSignal
    ? AbortSignal.any([timeoutController.signal, parentSignal])
    : timeoutController.signal;

  const cleanup = () => {
    clearTimeout(timer);
  };

  return {
    signal,
    cleanup,
    isTimeout: () => timedOut || timeoutController.signal.aborted,
  };
}

function handleFetchCancellationError(
  error: unknown,
  isTimeout: () => boolean,
  parentSignal?: AbortSignal,
): never {
  if (parentSignal?.aborted) {
    throw error;
  }
  if (
    isTimeout() ||
    (error instanceof Error && error.name === 'TimeoutError') ||
    error instanceof RequestTimeoutError
  ) {
    throw new RequestTimeoutError();
  }
  throw error;
}

/**
 * HTTP/SSRF transport layer for federation module.
 * 
 * Provides fetch methods with SSRF protection, redirect handling, timeout
 * enforcement, and parent signal propagation. All outbound requests must use
 * these methods to ensure consistent security controls.
 */
@Injectable()
export class FederationTransportService {
  async fetchWithTimeout(
    urlStr: string,
    timeout = FETCH_TIMEOUT,
    parentSignal?: AbortSignal,
    redirectChain: string[] = [],
  ): Promise<Response> {
    let target = new URL(urlStr);
    redirectChain.push(target.toString());

    if (target.protocol !== 'https:' && target.protocol !== 'http:') {
      throw new BadRequestException(`Unsupported protocol: ${target.protocol}`);
    }

    await assertPublicHostname(target.hostname);

    const { signal, cleanup, isTimeout } = createRequestSignal(timeout, parentSignal);

    const requestInit: RequestInit = {
      signal,
      headers: { Accept: '*/*' },
      redirect: 'manual' as const,
    };
    try {
      let response = await fetch(target.toString(), requestInit);
      let hops = 0;

      while (
        [301, 302, 303, 307, 308].includes(response.status) &&
        response.headers.has('location')
      ) {
        if (++hops > MAX_SAFE_REDIRECTS) {
          throw new BadGatewayException('Too many redirects');
        }
        target = new URL(response.headers.get('location')!, target);
        redirectChain.push(target.toString());
        if (target.protocol !== 'https:' && target.protocol !== 'http:') {
          throw new BadRequestException(`Unsupported protocol in redirect: ${target.protocol}`);
        }
        await assertPublicHostname(target.hostname);
        response = await fetch(target.toString(), requestInit);
      }
      return response;
    } catch (error) {
      handleFetchCancellationError(error, isTimeout, parentSignal);
    } finally {
      cleanup();
    }
  }

  async postJsonWithTimeout(
    url: string,
    body: Record<string, string>,
    headers: Record<string, string>,
    timeout: number,
    parentSignal?: AbortSignal,
  ): Promise<Response> {
    const target = new URL(url);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') {
      throw new BadRequestException(`Unsupported protocol: ${target.protocol}`);
    }
    await assertPublicHostname(target.hostname);

    const { signal, cleanup, isTimeout } = createRequestSignal(timeout, parentSignal);

    try {
      return await fetch(target.toString(), {
        method: 'POST',
        signal,
        headers,
        body: JSON.stringify(body),
        redirect: 'manual',
      });
    } catch (error) {
      handleFetchCancellationError(error, isTimeout, parentSignal);
    } finally {
      cleanup();
    }
  }

  async getJsonWithTimeout(
    url: string,
    headers: Record<string, string>,
    timeout: number,
    parentSignal?: AbortSignal,
  ): Promise<Response> {
    const target = new URL(url);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') {
      throw new BadRequestException(`Unsupported protocol: ${target.protocol}`);
    }
    await assertPublicHostname(target.hostname);

    const { signal, cleanup, isTimeout } = createRequestSignal(timeout, parentSignal);

    try {
      return await fetch(target.toString(), {
        method: 'GET',
        signal,
        headers,
        redirect: 'manual',
      });
    } catch (error) {
      handleFetchCancellationError(error, isTimeout, parentSignal);
    } finally {
      cleanup();
    }
  }

  async awaitWithinDeadline<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(new RequestTimeoutError());
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (value) => {
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        },
        (error: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  }

  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal?.aborted) {
        resolve();
        return;
      }
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
  }
}
