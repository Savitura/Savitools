import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiSelector } from '@/components/playground/api-selector';
import type { PlaygroundProvider } from '@/lib/api';

function ControlledSelector({ initial }: { initial: PlaygroundProvider }) {
  const [selected, setSelected] = useState(initial);
  return <ApiSelector selected={selected} onSelect={setSelected} />;
}

describe('ApiSelector', () => {
  it.each([
    ['fluxa', 'true', 'false'],
    ['crowdpay', 'false', 'true'],
  ] as const)('exposes the selected provider when %s is active', (initial, fluxa, crowdpay) => {
    render(<ControlledSelector initial={initial} />);

    expect(screen.getByRole('button', { name: /^Fluxa/ })).toHaveAttribute('aria-pressed', fluxa);
    expect(screen.getByRole('button', { name: /^CrowdPay/ })).toHaveAttribute(
      'aria-pressed',
      crowdpay,
    );
  });

  it.each(['{Enter}', ' '])(
    'moves the pressed state when %s selects another provider',
    async (key) => {
      const user = userEvent.setup();
      render(<ControlledSelector initial="fluxa" />);

      const fluxa = screen.getByRole('button', { name: /^Fluxa/ });
      const crowdpay = screen.getByRole('button', { name: /^CrowdPay/ });

      await user.tab();
      expect(fluxa).toHaveFocus();
      await user.tab();
      expect(crowdpay).toHaveFocus();
      await user.keyboard(key);

      expect(crowdpay).toHaveAttribute('aria-pressed', 'true');
      expect(fluxa).toHaveAttribute('aria-pressed', 'false');

      await user.tab({ shift: true });
      expect(fluxa).toHaveFocus();
      await user.keyboard(key);

      expect(fluxa).toHaveAttribute('aria-pressed', 'true');
      expect(crowdpay).toHaveAttribute('aria-pressed', 'false');
    },
  );
});
