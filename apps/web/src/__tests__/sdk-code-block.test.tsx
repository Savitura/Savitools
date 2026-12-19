import { render } from '@testing-library/react';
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
