import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { FederationTransportService, RequestTimeoutError } from './federation-transport.service';

const lookupMock = jest.fn();
jest.mock('dns/promises', () => ({
  lookup: (...args: unknown[]) => lookupMock(...args),
}));

describe('FederationTransportService', () => {
  let service: FederationTransportService;

  beforeEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    lookupMock.mockReset();
    lookupMock.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    global.fetch = jest.fn();
    service = new FederationTransportService();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('fetchWithTimeout', () => {
    it('successfully completes on valid response', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ success: true }),
        headers: new Headers(),
      });

      const res = await service.fetchWithTimeout('https://fed.example/success', 5000);
      expect(res.ok).toBe(true);
      expect(res.status).toBe(200);
    });

    it('rejects unsupported protocols', async () => {
      await expect(service.fetchWithTimeout('ftp://fed.example/test', 5000)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('enforces SSRF protection before issuing fetch', async () => {
      lookupMock.mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);
      await expect(service.fetchWithTimeout('https://127.0.0.1/ssrf', 5000)).rejects.toThrow();
    });

    it('follows redirects while passing the combined signal', async () => {
      const redirectResponse = {
        ok: false,
        status: 302,
        headers: new Headers({ location: 'https://fed.example/final' }),
      };
      const finalResponse = {
        ok: true,
        status: 200,
        headers: new Headers(),
      };

      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(redirectResponse)
        .mockResolvedValueOnce(finalResponse);

      const redirectChain: string[] = [];
      const res = await service.fetchWithTimeout(
        'https://fed.example/start',
        5000,
        undefined,
        redirectChain,
      );

      expect(res.ok).toBe(true);
      expect(redirectChain).toEqual(['https://fed.example/start', 'https://fed.example/final']);
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it('throws BadGatewayException when redirect limit exceeded', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        status: 302,
        headers: new Headers({ location: 'https://fed.example/loop' }),
      });

      await expect(service.fetchWithTimeout('https://fed.example/start', 5000)).rejects.toThrow(
        BadGatewayException,
      );
    });

    it('aborts when configured timeout expires', async () => {
      let passedSignal: AbortSignal | null | undefined;
      global.fetch = jest.fn().mockImplementation((_url: string, init?: RequestInit) => {
        passedSignal = init?.signal;
        return new Promise(() => undefined);
      });

      const promise = service.fetchWithTimeout('https://fed.example/test', 20);

      await expect(promise).rejects.toThrow(RequestTimeoutError);
      expect(passedSignal).toBeDefined();
      expect(passedSignal?.aborted).toBe(true);
    });

    it('aborts when parent signal is aborted in-flight', async () => {
      const parentController = new AbortController();
      let passedSignal: AbortSignal | null | undefined;
      let fetchStarted!: () => void;
      const fetchStartedPromise = new Promise<void>((resolve) => {
        fetchStarted = resolve;
      });

      global.fetch = jest.fn().mockImplementation((_url: string, init?: RequestInit) => {
        passedSignal = init?.signal;
        fetchStarted();
        return new Promise(() => undefined);
      });

      const promise = service.fetchWithTimeout(
        'https://fed.example/long',
        5000,
        parentController.signal,
      );

      await fetchStartedPromise;
      const customReason = new Error('Parent aborted');
      parentController.abort(customReason);

      await expect(promise).rejects.toThrow('Parent aborted');
      expect(passedSignal?.aborted).toBe(true);
    });

    it('aborts immediately when parent signal is already aborted', async () => {
      const parentController = new AbortController();
      const customReason = new Error('Already aborted');
      parentController.abort(customReason);

      let passedSignal: AbortSignal | null | undefined;
      global.fetch = jest.fn().mockImplementation((_url: string, init?: RequestInit) => {
        passedSignal = init?.signal;
        return Promise.resolve({ ok: true } as Response);
      });

      const promise = service.fetchWithTimeout(
        'https://fed.example/preaborted',
        5000,
        parentController.signal,
      );

      await expect(promise).rejects.toThrow('Already aborted');
      expect(passedSignal?.aborted).toBe(true);
    });

    it('cleans up timeout timer when request settles early', async () => {
      const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: () => Promise.resolve('ok'),
        json: () => Promise.resolve({ ok: true }),
        headers: new Headers(),
      });

      await service.fetchWithTimeout('https://fed.example/fast', 5000);

      expect(clearTimeoutSpy).toHaveBeenCalled();
      clearTimeoutSpy.mockRestore();
    });
  });

  describe('postJsonWithTimeout', () => {
    it('successfully posts JSON with correct headers', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 201,
        headers: new Headers(),
      });

      const res = await service.postJsonWithTimeout(
        'https://fed.example/post',
        { test: 'data' },
        { 'Content-Type': 'application/json' },
        5000,
      );

      expect(res.ok).toBe(true);
      expect(global.fetch).toHaveBeenCalledWith(
        'https://fed.example/post',
        expect.objectContaining({
          method: 'POST',
          body: '{"test":"data"}',
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    it('aborts when timeout expires', async () => {
      global.fetch = jest.fn().mockImplementation(() => new Promise(() => undefined));

      const promise = service.postJsonWithTimeout(
        'https://fed.example/post',
        { test: 'data' },
        { 'Content-Type': 'application/json' },
        20,
      );

      await expect(promise).rejects.toThrow(RequestTimeoutError);
    });

    it('aborts when parent signal aborts', async () => {
      const parentController = new AbortController();
      global.fetch = jest.fn().mockImplementation(() => new Promise(() => undefined));

      const promise = service.postJsonWithTimeout(
        'https://fed.example/post',
        { a: '1' },
        {},
        5000,
        parentController.signal,
      );

      parentController.abort(new Error('User cancelled POST'));

      await expect(promise).rejects.toThrow('User cancelled POST');
    });

    it('enforces SSRF protection', async () => {
      lookupMock.mockResolvedValue([{ address: '10.0.0.1', family: 4 }]);

      await expect(
        service.postJsonWithTimeout(
          'https://10.0.0.1/post',
          { test: 'data' },
          {},
          5000,
        ),
      ).rejects.toThrow();
    });
  });

  describe('getJsonWithTimeout', () => {
    it('successfully gets JSON with correct headers', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers(),
      });

      const res = await service.getJsonWithTimeout(
        'https://fed.example/get',
        { Accept: 'application/json' },
        5000,
      );

      expect(res.ok).toBe(true);
      expect(global.fetch).toHaveBeenCalledWith(
        'https://fed.example/get',
        expect.objectContaining({
          method: 'GET',
          headers: { Accept: 'application/json' },
        }),
      );
    });

    it('aborts when timeout expires', async () => {
      global.fetch = jest.fn().mockImplementation(() => new Promise(() => undefined));

      const promise = service.getJsonWithTimeout(
        'https://fed.example/get',
        { Accept: 'application/json' },
        20,
      );

      await expect(promise).rejects.toThrow(RequestTimeoutError);
    });

    it('aborts when parent signal aborts', async () => {
      const parentController = new AbortController();
      global.fetch = jest.fn().mockImplementation(() => new Promise(() => undefined));

      const promise = service.getJsonWithTimeout(
        'https://fed.example/get',
        {},
        5000,
        parentController.signal,
      );

      parentController.abort(new Error('User cancelled GET'));

      await expect(promise).rejects.toThrow('User cancelled GET');
    });
  });

  describe('SSRF protection table-driven tests', () => {
    const forbiddenIPs = [
      { ip: '127.0.0.1', desc: 'loopback' },
      { ip: '10.0.0.1', desc: 'private 10.0.0.0/8' },
      { ip: '172.16.0.1', desc: 'private 172.16.0.0/12' },
      { ip: '192.168.1.1', desc: 'private 192.168.0.0/16' },
      { ip: '169.254.169.254', desc: 'link-local/cloud metadata' },
      { ip: '100.64.0.1', desc: 'CGNAT' },
      { ip: '0.0.0.1', desc: 'reserved 0.0.0.0/8' },
      { ip: '224.0.0.1', desc: 'multicast' },
      { ip: '240.0.0.1', desc: 'reserved future use' },
    ];

    forbiddenIPs.forEach(({ ip, desc }) => {
      it(`blocks ${desc} (${ip})`, async () => {
        lookupMock.mockResolvedValue([{ address: ip, family: 4 }]);

        await expect(service.fetchWithTimeout(`https://${ip}/test`, 5000)).rejects.toThrow();
      });
    });
  });

  describe('awaitWithinDeadline', () => {
    it('resolves when promise settles before deadline', async () => {
      const controller = new AbortController();
      const promise = Promise.resolve('success');

      await expect(service.awaitWithinDeadline(promise, controller.signal)).resolves.toBe(
        'success',
      );
    });

    it('rejects with RequestTimeoutError when signal aborts', async () => {
      const controller = new AbortController();
      const promise = new Promise<string>(() => undefined);

      const result = service.awaitWithinDeadline(promise, controller.signal);
      controller.abort();

      await expect(result).rejects.toThrow(RequestTimeoutError);
    });

    it('rejects immediately when signal is already aborted', async () => {
      const controller = new AbortController();
      controller.abort();
      const promise = Promise.resolve('success');

      await expect(service.awaitWithinDeadline(promise, controller.signal)).rejects.toThrow(
        RequestTimeoutError,
      );
    });
  });

  describe('sleep', () => {
    it('resolves after specified milliseconds', async () => {
      const start = Date.now();
      await service.sleep(50);
      const elapsed = Date.now() - start;

      expect(elapsed).toBeGreaterThanOrEqual(45);
    });

    it('resolves immediately when signal is already aborted', async () => {
      const controller = new AbortController();
      controller.abort();

      const start = Date.now();
      await service.sleep(1000, controller.signal);
      const elapsed = Date.now() - start;

      expect(elapsed).toBeLessThan(50);
    });

    it('resolves when signal aborts during sleep', async () => {
      const controller = new AbortController();

      const start = Date.now();
      const sleepPromise = service.sleep(1000, controller.signal);

      setTimeout(() => controller.abort(), 50);

      await sleepPromise;
      const elapsed = Date.now() - start;

      expect(elapsed).toBeLessThan(200);
    });
  });
});
