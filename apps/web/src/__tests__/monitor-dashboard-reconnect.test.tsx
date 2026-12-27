import { act, fireEvent, render, screen } from '@testing-library/react';
import { MonitorDashboard } from '@/components/monitor/monitor-dashboard';
import { apiFetch } from '@/lib/api';

type Handler = (...args: unknown[]) => void;

const handlers = new Map<string, Handler[]>();
const connect = jest.fn();
const disconnect = jest.fn();
const removeAllListeners = jest.fn(() => handlers.clear());
const on = jest.fn((event: string, handler: Handler) => {
  handlers.set(event, [...(handlers.get(event) ?? []), handler]);
});
const socket = { on, connect, disconnect, removeAllListeners, connected: false };
const io = jest.fn((..._args: unknown[]) => socket);

jest.mock('socket.io-client', () => ({ io: (...args: unknown[]) => io(...args) }));
jest.mock('@/lib/api', () => ({
  API_ORIGIN: 'http://localhost:3001',
  apiFetch: jest.fn(),
  apiErrorMessage: (error: Error, fallback?: string) => error.message || fallback || 'error',
}));

const watch = {
  id: 'watch-1',
  publicKey: 'GEXAMPLE',
  label: 'Treasury',
  type: 'account',
  network: 'testnet',
  eventTypes: ['payment'],
  alertRules: [],
  cursorLedger: null,
  streamMode: 'sse',
  status: 'streaming',
  lastEventAt: null,
  lastError: null,
};

function emit(event: string, ...args: unknown[]) {
  for (const handler of handlers.get(event) ?? []) handler(...args);
}

describe('MonitorDashboard reconnect', () => {
  beforeEach(() => {
    handlers.clear();
    jest.clearAllMocks();
    socket.connected = false;
    jest.mocked(apiFetch).mockImplementation((path: string) => {
      if (path === '/monitor/watches') return Promise.resolve([watch]);
      return Promise.resolve({ items: [], total: 0 });
    });
  });

  it('reconnects the existing socket in place without reloading or losing the selected watch', async () => {
    const reload = jest.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, reload },
    });
    const scrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo');
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      value: jest.fn(),
    });

    try {
      render(<MonitorDashboard />);

      expect((await screen.findAllByText('Treasury')).length).toBeGreaterThan(0);
      expect(io).toHaveBeenCalledTimes(1);
      expect(on.mock.calls.filter(([event]) => event === 'watch_event')).toHaveLength(1);

      act(() => emit('disconnect', 'io server disconnect'));
      expect(screen.getByText('Stream disconnected')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));

      expect(socket.connect).toHaveBeenCalledTimes(1);
      expect(io).toHaveBeenCalledTimes(1);
      expect(reload).not.toHaveBeenCalled();
      expect(screen.getAllByText('Treasury').length).toBeGreaterThan(0);
      expect(on.mock.calls.filter(([event]) => event === 'watch_event')).toHaveLength(1);

      act(() => emit('connect'));
      expect(screen.getByText('Live stream connected')).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
      if (scrollTo) Object.defineProperty(HTMLElement.prototype, 'scrollTo', scrollTo);
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
    }
  });
});
