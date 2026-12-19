export interface ElementHighlighter {
  highlightElement(element: Element): void;
}

/**
 * Highlights a single rendered code element. Never touches other code blocks
 * on the page (unlike Prism.highlightAll()).
 */
export function highlightCodeElement(
  prism: ElementHighlighter,
  element: Element | null | undefined,
): void {
  if (!element) return;
  prism.highlightElement(element);
}
