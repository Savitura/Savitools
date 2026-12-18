import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StellarTomlPage from '@/app/[locale]/stellar-toml/page';
import { apiFetch } from '@/lib/api';

jest.mock('@/lib/api', () => ({ apiFetch: jest.fn() }));

it.each(['format', 'template'])(
  'preserves newer text until the user applies delayed %s output',
  async (action) => {
    const user = userEvent.setup();
    let finish!: (result: object) => void;
    jest.mocked(apiFetch).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );

    render(<StellarTomlPage />);
    const editor = () => screen.getByRole('textbox');
    fireEvent.change(editor(), { target: { value: 'Original draft' } });

    if (action === 'format') {
      await user.click(screen.getByRole('button', { name: 'Format' }));
    } else {
      await user.click(screen.getByRole('tab', { name: 'Templates' }));
      await user.click(screen.getByText('Minimal'));
      await user.click(screen.getByRole('tab', { name: 'Editor' }));
    }

    fireEvent.change(editor(), { target: { value: 'Newer draft' } });
    await act(async () => finish({ formatted: 'Delayed output', template: 'Delayed output' }));
    expect(editor()).toHaveValue('Newer draft');

    await user.click(screen.getByRole('button', { name: /^Apply / }));
    expect(editor()).toHaveValue('Delayed output');
  },
);
