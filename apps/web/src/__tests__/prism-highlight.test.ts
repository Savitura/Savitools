import { highlightCodeElement } from '@/lib/prism-highlight';

describe('highlightCodeElement', () => {
  it('highlights only the given element, never the whole document', () => {
    const prism = {
      highlightElement: jest.fn(),
      highlightAll: jest.fn(),
    };
    const sdkSnippet = { id: 'sdk' } as unknown as Element;
    const otherBlock = { id: 'other' } as unknown as Element;

    highlightCodeElement(prism, sdkSnippet);

    expect(prism.highlightElement).toHaveBeenCalledTimes(1);
    expect(prism.highlightElement).toHaveBeenCalledWith(sdkSnippet);
    expect(prism.highlightElement).not.toHaveBeenCalledWith(otherBlock);
    expect(prism.highlightAll).not.toHaveBeenCalled();
  });

  it('does nothing before the element is mounted', () => {
    const prism = { highlightElement: jest.fn() };
    highlightCodeElement(prism, null);
    expect(prism.highlightElement).not.toHaveBeenCalled();
  });
});
