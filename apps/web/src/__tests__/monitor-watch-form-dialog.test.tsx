import { randomUUID } from 'node:crypto';
import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WatchForm } from '@/components/monitor/watch-form';

jest.mock('@/lib/api', () => ({
  apiFetch: jest.fn(),
  apiErrorMessage: (error: Error) => error.message,
}));

Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: randomUUID });

function WatchFormHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Add watch
      </button>
      <WatchForm open={open} onClose={() => setOpen(false)} onAdd={jest.fn()} />
    </>
  );
}

describe('WatchForm modal accessibility', () => {
  it('moves focus into the named dialog, traps Tab, closes on Escape, and restores focus', async () => {
    const user = userEvent.setup();
    render(<WatchFormHarness />);

    const trigger = screen.getByRole('button', { name: 'Add watch' });
    await user.tab();
    expect(trigger).toHaveFocus();

    await user.keyboard('{Enter}');

    const dialog = await screen.findByRole('dialog', { name: 'Add watch' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) throw new Error('Expected focusable elements in dialog');

    last.focus();
    await user.tab();
    expect(first).toHaveFocus();

    first.focus();
    await user.tab({ shift: true });
    expect(last).toHaveFocus();

    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(trigger).toHaveFocus();
  });
});
