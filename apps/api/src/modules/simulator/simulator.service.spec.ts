import { SimulatorService } from './simulator.service';
import { BadRequestException } from '@nestjs/common';

// Keep the real guarded fetch path, but don't resolve public hosts during unit tests.
jest.mock('dns/promises', () => ({
  lookup: jest.fn().mockResolvedValue([{ address: '203.0.113.10', family: 4 }]),
}));

describe('SimulatorService', () => {
  let service: SimulatorService;
  let horizonFetch: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    horizonFetch = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('Unexpected Horizon request in test'));
    service = new SimulatorService();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('simulateFee', () => {
    it('returns fee stats from Horizon', async () => {
      horizonFetch.mockResolvedValueOnce(
        Response.json({
          last_ledger_base_fee: '100',
          fee_charged: { p10: '100', p50: '200', p90: '500', p99: '1000' },
          last_ledger: 12345,
        }),
      );

      const result = await service.simulateFee(3, 'testnet');

      expect(result.network).toBe('testnet');
      expect(result.operations).toBe(3);
      expect(result.baseFeeStroops).toBe(100);
      expect(result.totalFeeStroops).toBe(300);
      expect(result.totalFeeXlm).toBe('0.0000300');
      expect(result.lastLedger).toBe(12345);
    });

    it('throws for invalid network', async () => {
      await expect(service.simulateFee(1, 'invalid')).rejects.toThrow(BadRequestException);
    });

    it('throws on Horizon error', async () => {
      horizonFetch.mockResolvedValueOnce(
        new Response('', { status: 500, statusText: 'Internal Server Error' }),
      );

      const result = service.simulateFee(1, 'testnet');

      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow('Horizon error (500): Internal Server Error');
    });
  });

  describe('simulateStrictSend', () => {
    it('returns paths from Horizon', async () => {
      horizonFetch.mockResolvedValueOnce(
        Response.json({
          _embedded: {
            records: [
              {
                source_asset_type: 'native',
                source_amount: '100',
                destination_asset_type: 'credit_alphanum4',
                destination_asset_code: 'USDC',
                destination_asset_issuer: 'GISSUER',
                destination_amount: '10',
                path: [],
              },
            ],
          },
        }),
      );

      const result = await service.simulateStrictSend({
        sourceAsset: 'XLM',
        sourceAmount: '100',
        destAsset: 'USDC:GISSUER',
        network: 'testnet',
      });

      expect(result.mode).toBe('strict_send');
      expect(result.totalPathsFound).toBe(1);
      expect(result.bestPath.destinationAmount).toBe('10');
    });

    it('throws when no paths found', async () => {
      horizonFetch.mockResolvedValueOnce(Response.json({ _embedded: { records: [] } }));

      const result = service.simulateStrictSend({
        sourceAsset: 'XLM',
        sourceAmount: '100',
        destAsset: 'USDC:GISSUER',
        network: 'testnet',
      });

      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow('No path found from XLM to USDC:GISSUER on testnet');
    });
  });

  describe('simulateStrictReceive', () => {
    it('returns paths from Horizon', async () => {
      horizonFetch.mockResolvedValueOnce(
        Response.json({
          _embedded: {
            records: [
              {
                source_asset_type: 'native',
                source_amount: '15',
                destination_asset_type: 'credit_alphanum4',
                destination_asset_code: 'USDC',
                destination_asset_issuer: 'GISSUER',
                destination_amount: '10',
                path: [],
              },
            ],
          },
        }),
      );

      const result = await service.simulateStrictReceive({
        sourceAsset: 'XLM',
        destAsset: 'USDC:GISSUER',
        destAmount: '10',
        network: 'testnet',
      });

      expect(result.mode).toBe('strict_receive');
      expect(result.totalPathsFound).toBe(1);
      expect(result.sourceAmountNeeded).toBe('15');
    });
  });
});
