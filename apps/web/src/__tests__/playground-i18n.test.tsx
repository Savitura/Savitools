import { act, render, screen } from '@testing-library/react';
import { PlaygroundTool } from '@/components/playground/playground-tool';
import PlaygroundPage from '@/app/[locale]/playground/page';
import { fetchPlaygroundSpec, listPlaygroundApiKeys } from '@/lib/api';
import { DEFAULT_PLAYGROUND_COPY, type PlaygroundCopy } from '@/lib/playground-copy';
import en from '../../messages/en.json';
import es from '../../messages/es.json';

// Core Playground navigation and status text comes from locale messages (#781).

jest.mock('@/lib/api', () => ({
  fetchPlaygroundSpec: jest.fn(),
  proxyPlaygroundRequest: jest.fn(),
  listPlaygroundApiKeys: jest.fn(),
  savePlaygroundApiKey: jest.fn(),
  deletePlaygroundApiKey: jest.fn(),
}));

const mockGetMessages = jest.fn();
jest.mock('next-intl/server', () => ({ getMessages: () => mockGetMessages() }));

const mockedFetchSpec = jest.mocked(fetchPlaygroundSpec);
const spanish = es.playground as PlaygroundCopy;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(listPlaygroundApiKeys).mockResolvedValue([]);
});

describe('Playground copy catalogs', () => {
  it('keeps the English defaults identical to messages/en.json', () => {
    expect(en.playground).toEqual(DEFAULT_PLAYGROUND_COPY);
  });

  it('translates every Playground key for Spanish and keeps the placeholders', () => {
    expect(Object.keys(spanish).sort()).toEqual(Object.keys(DEFAULT_PLAYGROUND_COPY).sort());
    for (const key of Object.keys(DEFAULT_PLAYGROUND_COPY) as (keyof PlaygroundCopy)[]) {
      expect(spanish[key]).not.toBe(DEFAULT_PLAYGROUND_COPY[key]);
    }
    expect(spanish.loadFailed).toContain('{provider}');
    expect(spanish.loadFailed).toContain('{error}');
  });
});

describe('Spanish Playground render', () => {
  it('shows the Spanish loading state', async () => {
    mockedFetchSpec.mockReturnValue(new Promise(() => {}));

    render(<PlaygroundTool copy={spanish} />);

    expect(await screen.findByText('Cargando la especificación de la API…')).toBeInTheDocument();
    expect(screen.queryByText(/loading api specification/i)).not.toBeInTheDocument();
  });

  it('shows the Spanish failure message and Retry control', async () => {
    mockedFetchSpec.mockRejectedValue(new Error('Tiempo de espera agotado'));

    render(<PlaygroundTool copy={spanish} />);

    expect(
      await screen.findByText(
        'No se pudo cargar la especificación de la API de Fluxa. Tiempo de espera agotado',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('shows the Spanish empty state but leaves endpoint paths and methods untranslated', async () => {
    mockedFetchSpec.mockResolvedValue({
      provider: 'fluxa',
      spec: { paths: { '/v1/fx/rates': { get: { summary: 'Get exchange rate' } } } },
    });

    await act(async () => {
      render(<PlaygroundTool copy={spanish} />);
    });

    expect(
      screen.getByText('Selecciona un endpoint en la barra lateral para empezar'),
    ).toBeInTheDocument();
    expect(screen.getByText('/v1/fx/rates')).toBeInTheDocument();
    expect(screen.getByText('GET')).toBeInTheDocument();
  });

  it('renders the localized page title and description from the locale messages', async () => {
    mockGetMessages.mockResolvedValue(es);
    mockedFetchSpec.mockReturnValue(new Promise(() => {}));

    await act(async () => {
      render(await PlaygroundPage());
    });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Playground de API');
    expect(screen.getByText(spanish.description)).toBeInTheDocument();
    expect(await screen.findByText(spanish.loadingSpec)).toBeInTheDocument();
  });
});

describe('English Playground render (no locale copy)', () => {
  it('falls back to the English defaults', async () => {
    mockedFetchSpec.mockRejectedValue(new Error('Timeout'));

    render(<PlaygroundTool />);

    expect(
      await screen.findByText('Failed to load the Fluxa API specification. Timeout'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
