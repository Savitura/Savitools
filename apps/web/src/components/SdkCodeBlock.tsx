'use client';

import * as React from 'react';
import Prism from 'prismjs';
import 'prismjs/themes/prism-tomorrow.css';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-typescript';
import { AlertCircle, Copy, Check } from 'lucide-react';
import { highlightCodeElement } from '@/lib/prism-highlight';

interface SdkCodeBlockProps {
  code: string;
  language: string;
}

type CopyStatus = 'idle' | 'copied' | 'failed';

const COPY_STATUS_RESET_MS = 2000;

/** Selects the snippet so the user can copy it by hand when the clipboard API is unavailable or denied. */
function selectElementText(element: HTMLElement | null) {
  if (!element || typeof window === 'undefined' || !window.getSelection) return;
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
}

export const SdkCodeBlock = ({ code, language }: SdkCodeBlockProps) => {
  const [status, setStatus] = React.useState<CopyStatus>('idle');
  const codeRef = React.useRef<HTMLElement>(null);
  const resetTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    highlightCodeElement(Prism, codeRef.current);
  }, [code, language]);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (resetTimerRef.current !== null) clearTimeout(resetTimerRef.current);
    };
  }, []);

  const showStatus = (next: CopyStatus) => {
    if (!mountedRef.current) return;
    if (resetTimerRef.current !== null) clearTimeout(resetTimerRef.current);
    setStatus(next);
    // A failure stays visible until the next attempt so the manual-copy hint is not lost.
    resetTimerRef.current =
      next === 'copied'
        ? setTimeout(() => {
            resetTimerRef.current = null;
            if (mountedRef.current) setStatus('idle');
          }, COPY_STATUS_RESET_MS)
        : null;
  };

  const handleCopy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
      await navigator.clipboard.writeText(code);
      showStatus('copied');
    } catch {
      showStatus('failed');
      selectElementText(codeRef.current);
    }
  };

  const buttonLabel =
    status === 'copied'
      ? 'Code copied'
      : status === 'failed'
        ? 'Copy failed, try again'
        : 'Copy code';

  const getPrismLanguage = (lang: string) => {
    switch (lang.toLowerCase()) {
      case 'javascript':
      case 'typescript':
        return 'typescript';
      case 'python':
        return 'python';
      case 'go':
        return 'go';
      case 'curl':
        return 'bash';
      default:
        return 'typescript';
    }
  };

  return (
    <div className="relative group rounded-md overflow-hidden bg-[#1d1f21] border border-gray-800">
      <div className="absolute right-4 top-4 z-10 flex items-center space-x-2">
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="p-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded transition flex items-center justify-center"
          title={buttonLabel}
          aria-label={buttonLabel}
        >
          {status === 'copied' ? (
            <Check className="w-4 h-4 text-green-400" aria-hidden="true" />
          ) : status === 'failed' ? (
            <AlertCircle className="w-4 h-4 text-amber-400" aria-hidden="true" />
          ) : (
            <Copy className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>
      <p
        role="status"
        aria-live="polite"
        className={status === 'failed' ? 'px-6 pt-4 text-xs text-amber-300' : 'sr-only'}
      >
        {status === 'copied'
          ? 'Copied to clipboard.'
          : status === 'failed'
            ? 'Could not copy to the clipboard. The code is selected; press Ctrl+C (or Cmd+C) to copy it.'
            : ''}
      </p>
      <pre className="!m-0 !p-6 text-sm overflow-auto max-h-[400px]">
        <code
          key={`${language}:${code}`}
          ref={codeRef}
          className={`language-${getPrismLanguage(language)}`}
        >
          {code}
        </code>
      </pre>
    </div>
  );
};
