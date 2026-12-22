/**
 * SDK Generator page — stale code prevention (Savitura/Savitools).
 *
 * Covers:
 *  - Primary path: generated code is rendered after a successful API call.
 *  - Failure path: on a failed generation the error UI is shown and no stale
 *    code from a previous successful call remains visible.
 *  - Retry path: clicking Retry re-fetches and shows fresh code when the
 *    subsequent call succeeds; it does not merely clear the error UI.
 *  - Race-condition / stale-response guard: a slow response belonging to a
 *    superseded selection (or retry) is discarded and never rendered.
 */
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import SdkGeneratorPage from '@/app/sdk/page';
import LocalizedSdkGeneratorPage from '@/app/[locale]/sdk/page';
import { apiFetch } from '@/lib/api';

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

jest.mock('@/lib/api', () => ({
  apiFetch: jest.fn(),
}));

jest.mock('@/lib/client-error-reporter', () => ({ reportClientError: jest.fn() }));

jest.mock('@/lib/network-context', () => ({
  useNetwork: () => ({ network: 'testnet' }),
}));

// Render ToolPageShell as a plain wrapper so the test does not depend on
// next/link or the global ShareToolLink component.
jest.mock('@/components/tools/tool-page-shell', () => ({
  ToolPageShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// SdkCodeBlock imports Prism CSS which Jest cannot parse. Render a simple
// <pre> so assertions on generated code content still work.
jest.mock('@/components/SdkCodeBlock', () => ({
  SdkCodeBlock: ({ code, language }: { code: string; language: string }) => (
    <pre data-testid="sdk-code-block" data-language={language}>
      {code}
    </pre>
  ),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const apiFetchMock = apiFetch as jest.MockedFunction<typeof apiFetch>;

const TYPESCRIPT_CODE = `import axios from 'axios';\nconst response = await axios.get('https://api.example.com/items');`;
const PYTHON_CODE = `import requests\nresponse = requests.get('https://api.example.com/items')`;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SdkGeneratorPage — stale code prevention', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders generated code after a successful API call (primary path)', async () => {
    apiFetchMock.mockResolvedValueOnce({ code: TYPESCRIPT_CODE });

    render(<SdkGeneratorPage />);

    // The code block must appear once the fetch resolves.
    const codeBlock = await screen.findByTestId('sdk-code-block');
    expect(codeBlock).toHaveTextContent('import axios');

    // The error UI must not be shown for a successful call.
    expect(screen.queryByText('Failed to generate SDK code')).not.toBeInTheDocument();
  });

  it('shows the error UI and does not render stale code after a failed generation', async () => {
    // First call succeeds — puts code into state.
    apiFetchMock.mockResolvedValueOnce({ code: TYPESCRIPT_CODE });
    render(<SdkGeneratorPage />);
    await screen.findByTestId('sdk-code-block');

    // Second call (user switches to CrowdPay) fails — the previously rendered
    // code must not remain visible.
    apiFetchMock.mockRejectedValueOnce(new Error('Service unavailable'));

    const crowdPayButton = screen.getByRole('radio', { name: 'CrowdPay' });
    await userEvent.click(crowdPayButton);

    // Error heading must appear.
    expect(await screen.findByText('Failed to generate SDK code')).toBeInTheDocument();
    expect(screen.getByText('Service unavailable')).toBeInTheDocument();

    // The code block must be gone — stale TypeScript snippet must not appear.
    expect(screen.queryByTestId('sdk-code-block')).not.toBeInTheDocument();
    expect(screen.queryByText('import axios')).not.toBeInTheDocument();
  });

  it('re-fetches fresh code when Retry is clicked after a failure', async () => {
    // Initial call fails.
    apiFetchMock.mockRejectedValueOnce(new Error('timeout'));
    render(<SdkGeneratorPage />);
    expect(await screen.findByText('Failed to generate SDK code')).toBeInTheDocument();

    // Second call (triggered by Retry) succeeds.
    apiFetchMock.mockResolvedValueOnce({ code: TYPESCRIPT_CODE });

    const retryButton = screen.getByRole('button', { name: /retry/i });
    await userEvent.click(retryButton);

    // Fresh code must appear; error must be gone.
    const codeBlock = await screen.findByTestId('sdk-code-block');
    expect(codeBlock).toHaveTextContent('import axios');
    expect(screen.queryByText('Failed to generate SDK code')).not.toBeInTheDocument();

    // apiFetch must have been called twice: once on mount, once after Retry.
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
  });

  it('discards a stale response that arrives after a newer selection has been made', async () => {
    // The first fetch (Fluxa/TypeScript) is intentionally slow — it will only
    // resolve after the user has already switched to Python, whose fetch
    // resolves first with fresh code.
    let resolveFirstFetch!: (value: { code: string }) => void;
    const firstFetch = new Promise<{ code: string }>((resolve) => {
      resolveFirstFetch = resolve;
    });

    // On mount: slow stale fetch for TypeScript.
    apiFetchMock.mockReturnValueOnce(firstFetch as Promise<unknown>);
    // After tab switch: fast fresh fetch for Python.
    apiFetchMock.mockResolvedValueOnce({ code: PYTHON_CODE });

    render(<SdkGeneratorPage />);

    // Switch to Python before the first fetch resolves.
    const pythonTab = screen.getByRole('tab', { name: 'Python' });
    await userEvent.click(pythonTab);

    // Wait for the Python code to appear.
    const codeBlock = await screen.findByTestId('sdk-code-block');
    expect(codeBlock).toHaveTextContent('import requests');

    // Now the stale TypeScript response arrives — it must be discarded.
    await act(async () => {
      resolveFirstFetch({ code: TYPESCRIPT_CODE });
      await firstFetch;
    });
    expect(screen.queryByText('import axios')).not.toBeInTheDocument();
    expect(screen.getByTestId('sdk-code-block')).toHaveTextContent('import requests');
  });

  it('shows actionable retry feedback instead of an empty code block when code is missing', async () => {
    apiFetchMock.mockResolvedValueOnce({});

    render(<SdkGeneratorPage />);

    expect(await screen.findByText('Failed to generate SDK code')).toBeInTheDocument();
    expect(
      screen.getByText('The SDK generator returned empty code. Please try again.'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('sdk-code-block')).not.toBeInTheDocument();

    apiFetchMock.mockResolvedValueOnce({ code: TYPESCRIPT_CODE });
    await userEvent.click(screen.getByRole('button', { name: /retry/i }));

    const codeBlock = await screen.findByTestId('sdk-code-block');
    expect(codeBlock).toHaveTextContent('import axios');
    expect(screen.queryByText('Failed to generate SDK code')).not.toBeInTheDocument();
  });

  it('treats whitespace-only SDK code as an error rather than a valid copy target', async () => {
    apiFetchMock.mockResolvedValueOnce({ code: '   \n\t  ' });

    render(<SdkGeneratorPage />);

    expect(await screen.findByText('Failed to generate SDK code')).toBeInTheDocument();
    expect(screen.queryByTestId('sdk-code-block')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });
});

describe.each([
  ['/sdk', SdkGeneratorPage],
  ['/[locale]/sdk', LocalizedSdkGeneratorPage],
])('SdkGeneratorPage setup steps (%s)', (_route, Page) => {
  beforeEach(() => {
    jest.clearAllMocks();
    apiFetchMock.mockResolvedValue({ code: TYPESCRIPT_CODE });
  });

  const setupText = () =>
    screen.getByRole('heading', { level: 4 }).nextElementSibling?.textContent ?? '';

  it('shows the Go version and no external Go dependency for the Go sample', async () => {
    render(<Page />);
    await userEvent.click(screen.getByRole('tab', { name: 'Go' }));

    expect(screen.getByRole('heading', { level: 4, name: 'Prerequisites' })).toBeInTheDocument();
    const steps = setupText();
    expect(steps).toContain('Requires Go 1.16 or later');
    expect(steps).toContain('go run main.go');
    // net/http is in the standard library: nothing is fetched with `go get`.
    expect(steps).not.toMatch(/^go get/m);
    expect(steps).not.toContain('go get net/http');
    // A module is only initialised for the optional binary build.
    expect(steps.indexOf('go mod init')).toBeGreaterThan(steps.indexOf('go run main.go'));
  });

  it('keeps the package install step for TypeScript and Python', async () => {
    render(<Page />);
    await screen.findByTestId('sdk-code-block');

    expect(
      screen.getByRole('heading', { level: 4, name: 'Install Dependencies' }),
    ).toBeInTheDocument();
    expect(setupText()).toBe('npm install axios');

    await userEvent.click(screen.getByRole('tab', { name: 'Python' }));
    expect(setupText()).toBe('pip install requests');
  });
});

describe.each([
  ['/sdk', SdkGeneratorPage],
  ['/[locale]/sdk', LocalizedSdkGeneratorPage],
])('SdkGeneratorPage API Definition radio group (%s, #764)', (_route, Page) => {
  beforeEach(() => {
    jest.clearAllMocks();
    apiFetchMock.mockResolvedValue({ code: TYPESCRIPT_CODE });
  });

  const lastRequestSpec = () => {
    const lastCall = apiFetchMock.mock.calls[apiFetchMock.mock.calls.length - 1];
    return JSON.parse(String(lastCall[1]?.body)) as { spec: string; language: string };
  };

  it('exposes radio group semantics and a single roving tab stop entering at the selected option', async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Before group</button>
        <Page />
      </>,
    );
    await screen.findByTestId('sdk-code-block');

    const group = screen.getByRole('radiogroup', { name: 'API Definition' });
    expect(group).toHaveAttribute('aria-orientation', 'vertical');

    const fluxa = screen.getByRole('radio', { name: 'Fluxa' });
    const crowdPay = screen.getByRole('radio', { name: 'CrowdPay' });
    expect(fluxa).toHaveAttribute('type', 'button');
    expect(crowdPay).toHaveAttribute('type', 'button');
    expect(fluxa).toBeChecked();
    expect(crowdPay).not.toBeChecked();
    expect(fluxa).toHaveAttribute('tabindex', '0');
    expect(crowdPay).toHaveAttribute('tabindex', '-1');

    // Tab from outside enters once at the selected option, and the next Tab exits the group.
    await user.click(screen.getByRole('button', { name: 'Before group' }));
    await user.tab();
    expect(fluxa).toHaveFocus();

    await user.tab();
    expect(crowdPay).not.toHaveFocus();
    expect(screen.getByRole('tab', { name: 'TypeScript' })).toHaveFocus();

    // Selecting CrowdPay moves the sole tab stop to CrowdPay.
    await user.click(crowdPay);
    await screen.findByTestId('sdk-code-block');
    expect(crowdPay).toBeChecked();
    expect(fluxa).not.toBeChecked();
    expect(fluxa).toHaveAttribute('tabindex', '-1');
    expect(crowdPay).toHaveAttribute('tabindex', '0');

    await user.click(screen.getByRole('button', { name: 'Before group' }));
    await user.tab();
    expect(crowdPay).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('tab', { name: 'TypeScript' })).toHaveFocus();
  });

  it('supports ArrowRight, ArrowDown, ArrowLeft, ArrowUp, wrapping, Home, and End with one generation per change', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await screen.findByTestId('sdk-code-block');
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    expect(lastRequestSpec()).toEqual({ spec: 'fluxa', language: 'typescript' });

    const fluxa = screen.getByRole('radio', { name: 'Fluxa' });
    const crowdPay = screen.getByRole('radio', { name: 'CrowdPay' });

    await user.tab();
    expect(fluxa).toHaveFocus();

    // ArrowRight moves forward and generates once for CrowdPay.
    await user.keyboard('{ArrowRight}');
    await screen.findByTestId('sdk-code-block');
    expect(crowdPay).toHaveFocus();
    expect(crowdPay).toBeChecked();
    expect(fluxa).not.toBeChecked();
    expect(crowdPay).toHaveAttribute('tabindex', '0');
    expect(fluxa).toHaveAttribute('tabindex', '-1');
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
    expect(lastRequestSpec()).toEqual({ spec: 'crowdpay', language: 'typescript' });

    // ArrowDown wraps from last option back to first and generates once for Fluxa.
    await user.keyboard('{ArrowDown}');
    await screen.findByTestId('sdk-code-block');
    expect(fluxa).toHaveFocus();
    expect(fluxa).toBeChecked();
    expect(apiFetchMock).toHaveBeenCalledTimes(3);
    expect(lastRequestSpec()).toEqual({ spec: 'fluxa', language: 'typescript' });

    // ArrowLeft wraps from first option back to last and generates once for CrowdPay.
    await user.keyboard('{ArrowLeft}');
    await screen.findByTestId('sdk-code-block');
    expect(crowdPay).toHaveFocus();
    expect(crowdPay).toBeChecked();
    expect(apiFetchMock).toHaveBeenCalledTimes(4);
    expect(lastRequestSpec()).toEqual({ spec: 'crowdpay', language: 'typescript' });

    // ArrowUp moves backward to Fluxa and generates once.
    await user.keyboard('{ArrowUp}');
    await screen.findByTestId('sdk-code-block');
    expect(fluxa).toHaveFocus();
    expect(fluxa).toBeChecked();
    expect(apiFetchMock).toHaveBeenCalledTimes(5);
    expect(lastRequestSpec()).toEqual({ spec: 'fluxa', language: 'typescript' });

    // End selects the last option; pressing End again does not trigger a duplicate request.
    await user.keyboard('{End}');
    await screen.findByTestId('sdk-code-block');
    expect(crowdPay).toHaveFocus();
    expect(crowdPay).toBeChecked();
    expect(apiFetchMock).toHaveBeenCalledTimes(6);
    expect(lastRequestSpec()).toEqual({ spec: 'crowdpay', language: 'typescript' });

    await user.keyboard('{End}');
    expect(crowdPay).toHaveFocus();
    expect(apiFetchMock).toHaveBeenCalledTimes(6);

    // Home selects the first option; pressing Home again does not trigger a duplicate request.
    await user.keyboard('{Home}');
    await screen.findByTestId('sdk-code-block');
    expect(fluxa).toHaveFocus();
    expect(fluxa).toBeChecked();
    expect(apiFetchMock).toHaveBeenCalledTimes(7);
    expect(lastRequestSpec()).toEqual({ spec: 'fluxa', language: 'typescript' });

    await user.keyboard('{Home}');
    expect(fluxa).toHaveFocus();
    expect(apiFetchMock).toHaveBeenCalledTimes(7);
  });

  it('does not trigger duplicate generation when clicked or navigated inside a form', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Page />
      </form>,
    );
    await screen.findByTestId('sdk-code-block');
    expect(apiFetchMock).toHaveBeenCalledTimes(1);

    const crowdPay = screen.getByRole('radio', { name: 'CrowdPay' });
    await user.click(crowdPay);
    await screen.findByTestId('sdk-code-block');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
    expect(lastRequestSpec()).toEqual({ spec: 'crowdpay', language: 'typescript' });

    await user.keyboard('{ArrowDown}');
    await screen.findByTestId('sdk-code-block');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(apiFetchMock).toHaveBeenCalledTimes(3);
    expect(lastRequestSpec()).toEqual({ spec: 'fluxa', language: 'typescript' });
  });
});
