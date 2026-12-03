import { Test, TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { SequencePlannerController } from './sequence-planner.controller';
import { SequencePlannerService } from './sequence-planner.service';
import {
  AccountSequenceDto,
  SequencePlanRequestDto,
  ValidateSequenceDto,
} from './dto/sequence-plan.dto';

describe('SequencePlannerController', () => {
  let controller: SequencePlannerController;
  let service: {
    getAccountSequence: jest.Mock;
    validateSequence: jest.Mock;
    planSequences: jest.Mock;
  };

  const ACCOUNT = 'GCKFBEIYTKP6JY4DOUCTNBQG2FWHUB7ETGJZ7RCDYA32U4E6T2WDDMWU';

  beforeEach(async () => {
    service = {
      getAccountSequence: jest.fn(),
      validateSequence: jest.fn(),
      planSequences: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [SequencePlannerController],
      providers: [{ provide: SequencePlannerService, useValue: service }],
    }).compile();

    controller = module.get<SequencePlannerController>(SequencePlannerController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('getAccountSequence', () => {
    it('should delegate to the service with account and network', async () => {
      const dto: AccountSequenceDto = { account: ACCOUNT, network: 'testnet' };
      const response = {
        account: ACCOUNT,
        currentSequence: '12345',
        nextSequence: '12346',
      };
      service.getAccountSequence.mockResolvedValue(response);

      const result = await controller.getAccountSequence(dto);

      expect(service.getAccountSequence).toHaveBeenCalledWith(ACCOUNT, 'testnet');
      expect(result).toEqual(response);
    });

    it('should propagate service errors', async () => {
      const dto: AccountSequenceDto = { account: ACCOUNT, network: 'mainnet' };
      service.getAccountSequence.mockRejectedValue(new Error('horizon unavailable'));

      await expect(controller.getAccountSequence(dto)).rejects.toThrow('horizon unavailable');
    });

    it('should reject an empty account via DTO validation', async () => {
      const pipe = new ValidationPipe();
      const metadata = { type: 'query' as const, metatype: AccountSequenceDto, data: '' };
      await expect(pipe.transform({ account: '' }, metadata)).rejects.toBeDefined();
    });
  });

  describe('validateSequence', () => {
    it('should delegate to the service with account, proposed sequence and network', async () => {
      const dto: ValidateSequenceDto = {
        account: ACCOUNT,
        proposedSequence: 12346,
        network: 'testnet',
      };
      const response = {
        isValid: true,
        currentSequence: '12345',
        nextValidSequence: '12346',
        gap: 0,
        issues: ['Sequence number is valid and ready to use'],
      };
      service.validateSequence.mockResolvedValue(response);

      const result = await controller.validateSequence(dto);

      expect(service.validateSequence).toHaveBeenCalledWith(ACCOUNT, 12346, 'testnet');
      expect(result).toEqual(response);
    });

    it('should reject a negative proposed sequence via DTO validation', async () => {
      const pipe = new ValidationPipe();
      const metadata = { type: 'body' as const, metatype: ValidateSequenceDto, data: '' };
      await expect(
        pipe.transform({ account: ACCOUNT, proposedSequence: -1 }, metadata),
      ).rejects.toBeDefined();
    });

    it('should reject a non-numeric proposed sequence via DTO validation', async () => {
      const pipe = new ValidationPipe();
      const metadata = { type: 'body' as const, metatype: ValidateSequenceDto, data: '' };
      await expect(
        pipe.transform({ account: ACCOUNT, proposedSequence: 'abc' }, metadata),
      ).rejects.toBeDefined();
    });
  });

  describe('planSequences', () => {
    it('should delegate transactions and network to the service', async () => {
      const dto: SequencePlanRequestDto = {
        transactions: [
          { id: 'payment-1', sourceAccount: ACCOUNT, description: 'Payment' },
          { id: 'payment-2', sourceAccount: ACCOUNT, dependencies: ['payment-1'] },
        ],
        network: 'testnet',
      };
      const response = {
        plannedTransactions: [],
        conflicts: [],
        accountSequences: [],
        summary: { total: 2, valid: 2, conflicts: 0, warnings: 0 },
      };
      service.planSequences.mockResolvedValue(response);

      const result = await controller.planSequences(dto);

      expect(service.planSequences).toHaveBeenCalledWith(dto.transactions, 'testnet');
      expect(result).toEqual(response);
    });

    it('should propagate service errors', async () => {
      const dto: SequencePlanRequestDto = {
        transactions: [{ id: 'a', sourceAccount: ACCOUNT }],
        network: 'mainnet',
      };
      service.planSequences.mockRejectedValue(new Error('planning failed'));

      await expect(controller.planSequences(dto)).rejects.toThrow('planning failed');
    });

    it('should reject a transaction missing its id via DTO validation', async () => {
      const pipe = new ValidationPipe();
      const metadata = { type: 'body' as const, metatype: SequencePlanRequestDto, data: '' };
      await expect(
        pipe.transform(
          { transactions: [{ sourceAccount: ACCOUNT }], network: 'testnet' },
          metadata,
        ),
      ).rejects.toBeDefined();
    });

    it('should reject a non-array transactions field via DTO validation', async () => {
      const pipe = new ValidationPipe();
      const metadata = { type: 'body' as const, metatype: SequencePlanRequestDto, data: '' };
      await expect(
        pipe.transform({ transactions: 'nope', network: 'testnet' }, metadata),
      ).rejects.toBeDefined();
    });
  });
});
