import { Test, TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { SdkgenController } from './sdkgen.controller';
import { SdkgenService } from './sdkgen.service';
import { GenerateSdkDto } from './dto/generate-sdk.dto';

describe('SdkgenController', () => {
  let controller: SdkgenController;
  let service: { generate: jest.Mock };

  beforeEach(async () => {
    service = { generate: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [SdkgenController],
      providers: [{ provide: SdkgenService, useValue: service }],
    }).compile();

    controller = module.get<SdkgenController>(SdkgenController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('generate', () => {
    it('should delegate to SdkgenService.generate with the dto and return { code }', () => {
      const dto: GenerateSdkDto = {
        spec: 'fluxa',
        language: 'typescript',
        endpoint: 'https://api.example.com',
      };
      service.generate.mockReturnValue('export const x = 1;');

      const result = controller.generate(dto);

      expect(service.generate).toHaveBeenCalledWith(dto);
      expect(result).toEqual({ code: 'export const x = 1;' });
    });

    it('should return { code } with the value produced by the service', () => {
      const dto: GenerateSdkDto = { spec: 'crowdpay', language: 'python' };
      service.generate.mockReturnValue('class Client: pass');

      expect(controller.generate(dto)).toEqual({ code: 'class Client: pass' });
    });

    it('should propagate errors thrown by the service', () => {
      const dto: GenerateSdkDto = { spec: 'fluxa', language: 'go' };
      service.generate.mockImplementation(() => {
        throw new Error('generation failed');
      });

      expect(() => controller.generate(dto)).toThrow('generation failed');
    });
  });

  describe('DTO validation', () => {
    const pipe = new ValidationPipe();
    const metadata = { type: 'body' as const, metatype: GenerateSdkDto, data: '' };

    it('should accept a valid payload', async () => {
      const value = { spec: 'fluxa', language: 'typescript' };
      await expect(pipe.transform(value, metadata)).resolves.toBeDefined();
    });

    it('should accept a valid payload with an optional endpoint', async () => {
      const value = { spec: 'crowdpay', language: 'typescript', endpoint: 'https://api.example.com' };
      await expect(pipe.transform(value, metadata)).resolves.toBeDefined();
    });

    it('should reject an unknown spec', async () => {
      const value = { spec: 'unknown', language: 'typescript' };
      await expect(pipe.transform(value, metadata)).rejects.toBeDefined();
    });

    it('should reject a missing language', async () => {
      const value = { spec: 'fluxa' };
      await expect(pipe.transform(value, metadata)).rejects.toBeDefined();
    });

    it('should reject a non-string endpoint', async () => {
      const value = { spec: 'fluxa', language: 'typescript', endpoint: 42 };
      await expect(pipe.transform(value, metadata)).rejects.toBeDefined();
    });
  });
});
