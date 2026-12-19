import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import NetworkStatusPageContent from '@/components/network/network-status-page';
import {
  getNetworkHistory,
  getNetworkStatus,
  listNetworkProfiles,
  createNetworkProfile,
  updateNetworkProfile,
  deleteNetworkProfile,
  importNetworkProfile,
  exportNetworkProfile,
  verifyNetworkPassphrase,
  type NetworkProfile,
  type NetworkStatusResult,
  type NetworkHistoryResult,
} from '@/lib/api';

jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return {
    ...actual,
    getNetworkHistory: jest.fn(),
    getNetworkStatus: jest.fn(),
    listNetworkProfiles: jest.fn(),
    createNetworkProfile: jest.fn(),
    updateNetworkProfile: jest.fn(),
    deleteNetworkProfile: jest.fn(),
    importNetworkProfile: jest.fn(),
    exportNetworkProfile: jest.fn(),
    verifyNetworkPassphrase: jest.fn(),
  };
});

jest.mock('recharts', () => {
  const React = require('react');
  const Passthrough = ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children);
  return {
    Area: Passthrough,
    CartesianGrid: Passthrough,
    ComposedChart: Passthrough,
    Line: Passthrough,
    ResponsiveContainer: Passthrough,
    Tooltip: Passthrough,
    XAxis: Passthrough,
    YAxis: Passthrough,
  };
});

const getNetworkStatusMock = getNetworkStatus as jest.MockedFunction<typeof getNetworkStatus>;
const getNetworkHistoryMock = getNetworkHistory as jest.MockedFunction<typeof getNetworkHistory>;
const listNetworkProfilesMock = listNetworkProfiles as jest.MockedFunction<
  typeof listNetworkProfiles
>;
const createNetworkProfileMock = createNetworkProfile as jest.MockedFunction<
  typeof createNetworkProfile
>;
const updateNetworkProfileMock = updateNetworkProfile as jest.MockedFunction<
  typeof updateNetworkProfile
>;
const deleteNetworkProfileMock = deleteNetworkProfile as jest.MockedFunction<
  typeof deleteNetworkProfile
>;
const importNetworkProfileMock = importNetworkProfile as jest.MockedFunction<
  typeof importNetworkProfile
>;
const exportNetworkProfileMock = exportNetworkProfile as jest.MockedFunction<
  typeof exportNetworkProfile
>;
const verifyNetworkPassphraseMock = verifyNetworkPassphrase as jest.MockedFunction<
  typeof verifyNetworkPassphrase
>;

const STATUS_FIXTURE: NetworkStatusResult = {
  timestamp: 1766102400000,
  network: 'mainnet',
  passphrase: 'Public Global Stellar Network ; September 2015',
  ledger: {
    sequence: 123456,
    closeTime: '2026-12-19T00:00:00Z',
    secondsSinceClose: 4,
    avgCloseTime: 5,
  },
  fees: {
    baseFee: { min: 100, mode: 100, max: 200 },
    percentiles: { p10: 100, p50: 100, p90: 200, p99: 500 },
  },
  latency: 180,
};

const HISTORY_FIXTURE = {
  network: 'mainnet',
  windowMinutes: 60,
  samples: [],
  summary: {
    uptimePercent: 100,
    sampleCount: 10,
    p50LatencyMs: 180,
    p95LatencyMs: 250,
    outageCount: 0,
  },
} as unknown as NetworkHistoryResult;

const CREATED_PROFILE: NetworkProfile = {
  id: 'profile-custom-1',
  name: 'Custom Horizon',
  horizonUrl: 'https://horizon.custom.example',
  networkPassphrase: 'Test SDF Network ; September 2015',
  friendbotUrl: '',
  isDefault: false,
};

describe('NetworkStatusPageContent profile saving', () => {
  jest.setTimeout(15000);

  beforeEach(() => {
    jest.clearAllMocks();
    getNetworkStatusMock.mockResolvedValue(STATUS_FIXTURE);
    getNetworkHistoryMock.mockResolvedValue(HISTORY_FIXTURE);
    listNetworkProfilesMock.mockResolvedValue([]);
    updateNetworkProfileMock.mockResolvedValue(CREATED_PROFILE);
    deleteNetworkProfileMock.mockResolvedValue({ success: true });
    importNetworkProfileMock.mockResolvedValue(CREATED_PROFILE);
    exportNetworkProfileMock.mockResolvedValue({} as never);
    verifyNetworkPassphraseMock.mockResolvedValue({
      match: true,
      actualPassphrase: 'Test SDF Network ; September 2015',
    } as never);
  });

  async function openManagerAndFillForm() {
    render(<NetworkStatusPageContent />);
    const profilesBtn = await screen.findByRole('button', { name: /profiles/i });
    fireEvent.click(profilesBtn);

    fireEvent.change(screen.getByPlaceholderText('Profile name'), {
      target: { value: 'Custom Horizon' },
    });
    fireEvent.change(screen.getByPlaceholderText('Horizon URL'), {
      target: { value: 'https://horizon.custom.example' },
    });
    fireEvent.change(screen.getByPlaceholderText('Network passphrase'), {
      target: { value: 'Test SDF Network ; September 2015' },
    });
  }

  it('confirms saved profile and offers a list retry without repeating the write when list refresh fails', async () => {
    // Mount succeeds, post-save refresh fails, manual retry succeeds
    listNetworkProfilesMock
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('List endpoint unavailable'))
      .mockResolvedValueOnce([CREATED_PROFILE]);
    createNetworkProfileMock.mockResolvedValueOnce(CREATED_PROFILE);

    await openManagerAndFillForm();
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(createNetworkProfileMock).toHaveBeenCalledTimes(1));

    // Confirm saved result is shown and form is reset so user is not asked to resave
    expect(await screen.findByText(/Profile "Custom Horizon" saved\./i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Profile name')).toHaveValue('');
    expect(screen.queryByText('Could not save profile.')).not.toBeInTheDocument();

    // Refresh error offers a retry button
    expect(
      screen.getByText(/Profile was saved, but the profile list could not be refreshed\./i),
    ).toBeInTheDocument();

    const retryButton = screen.getByRole('button', { name: /retry refresh/i });
    fireEvent.click(retryButton);

    await waitFor(() => expect(listNetworkProfilesMock).toHaveBeenCalledTimes(3));
    // Retrying list refresh must NOT repeat the create write
    expect(createNetworkProfileMock).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText(/profile list could not be refreshed/i),
    ).not.toBeInTheDocument();
  });

  it('keeps failed saves distinguishable and preserves form input for retry', async () => {
    createNetworkProfileMock.mockRejectedValueOnce(new Error('Server error'));

    await openManagerAndFillForm();
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    expect(await screen.findByText('Could not save profile.')).toBeInTheDocument();
    expect(screen.queryByText(/Profile "Custom Horizon" saved\./i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /retry refresh/i })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Profile name')).toHaveValue('Custom Horizon');
  });
});

