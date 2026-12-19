import { act, fireEvent, render, screen } from '@testing-library/react';
import Prism from 'prismjs';

jest.mock('prismjs/themes/prism-tomorrow.css', () => ({}));

import { SdkCodeBlock } from '@/components/SdkCodeBlock';

describe('SdkCodeBlock highlighting', () => {
  afterEach(() => jest.restoreAllMocks());

  it('highlights the SDK snippet on a language switch without touching another code block', () => {
    const highlightAll = jest.spyOn(Prism, 'highlightAll');
    const highlightElement = jest.spyOn(Prism, 'highlightElement');

    const { container, rerender } = render(
      <div>
        <SdkCodeBlock code={'print("hi")'} language="python" />
        <pre>
          <code id="elsewhere" className="language-typescript">
            {'const untouched = 1;'}
          </code>
        </pre>
      </div>,
    );
    const elsewhere = container.querySelector('#elsewhere') as HTMLElement;
    highlightElement.mockClear();

    rerender(
      <div>
        <SdkCodeBlock code={'fmt.Println("hi")'} language="go" />
        <pre>
          <code id="elsewhere" className="language-typescript">
            {'const untouched = 1;'}
          </code>
        </pre>
      </div>,
    );

    const sdkCode = container.querySelector('pre code.language-go') as HTMLElement;
    expect(sdkCode).not.toBeNull();
    expect(highlightElement).toHaveBeenCalledTimes(1);
    expect(highlightElement).toHaveBeenCalledWith(sdkCode);
    expect(highlightElement).not.toHaveBeenCalledWith(elsewhere);
    expect(highlightAll).not.toHaveBeenCalled();
    // Prism tokenised the SDK snippet but left the other block as plain text.
    expect(sdkCode.querySelector('.token')).not.toBeNull();
    expect(elsewhere.querySelector('.token')).toBeNull();
  });
});

describe('SdkCodeBlock copy feedback (#767)', () => {
  let writeText: jest.Mock;

  const setClipboard = (impl: jest.Mock | undefined) => {
    Object.defineProperty(navigator, 'clipboard', {
      value: impl ? { writeText: impl } : undefined,
      writable: true,
      configurable: true,
    });
  };

  beforeEach(() => {
    writeText = jest.fn();
    setClipboard(writeText);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('does not report Copied until the clipboard write resolves', async () => {
    let resolveWrite!: () => void;
    writeText.mockReturnValue(new Promise<void>((resolve) => (resolveWrite = resolve)));
    render(<SdkCodeBlock code="const a = 1;" language="typescript" />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(writeText).toHaveBeenCalledWith('const a = 1;');
    // Still pending: no success claim yet.
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('');

    await act(async () => resolveWrite());

    expect(screen.getByRole('button', { name: 'Code copied' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Copied to clipboard.');
  });

  it('reports a rejected write with a manual-copy fallback and selects the code', async () => {
    writeText.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    render(<SdkCodeBlock code="print('hi')" language="python" />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    });

    expect(screen.getByRole('button', { name: 'Copy failed, try again' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/Could not copy to the clipboard/);
    expect(screen.queryByRole('button', { name: 'Code copied' })).not.toBeInTheDocument();
    const selection = window.getSelection();
    const codeElement = document.querySelector('pre code');
    expect(selection?.rangeCount).toBe(1);
    expect(selection?.getRangeAt(0).startContainer).toBe(codeElement);
  });

  it('falls back the same way when the Clipboard API is unavailable', async () => {
    setClipboard(undefined);
    render(<SdkCodeBlock code="echo hi" language="curl" />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    });

    expect(screen.getByRole('button', { name: 'Copy failed, try again' })).toBeInTheDocument();
  });

  it('resets Copied after the delay and cancels the timer on unmount', async () => {
    jest.useFakeTimers();
    writeText.mockResolvedValue(undefined);
    const setSpy = jest.spyOn(globalThis, 'setTimeout');
    const clearSpy = jest.spyOn(globalThis, 'clearTimeout');
    const { unmount } = render(<SdkCodeBlock code="x" language="go" />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    });
    expect(screen.getByRole('button', { name: 'Code copied' })).toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument();

    setSpy.mockClear();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    });
    const resetCall = setSpy.mock.calls.findIndex(([, delay]) => delay === 2000);
    expect(resetCall).toBeGreaterThanOrEqual(0);
    const resetTimer = setSpy.mock.results[resetCall].value;
    clearSpy.mockClear();
    unmount();
    expect(clearSpy).toHaveBeenCalledWith(resetTimer);
  });
});
