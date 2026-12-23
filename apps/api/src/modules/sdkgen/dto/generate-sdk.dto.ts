import { IsIn, IsOptional, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class GenerateSdkDto {
  @ApiProperty({
    example: 'fluxa',
    enum: ['fluxa', 'crowdpay'],
    description: 'API spec to generate SDK from',
  })
  @IsIn(['fluxa', 'crowdpay'])
  spec: 'fluxa' | 'crowdpay';

  @ApiProperty({ example: 'typescript', description: 'Target programming language' })
  @IsString()
  language: string;

  @ApiProperty({
    example: '/v1/transfers',
    required: false,
    description:
      "Optional OpenAPI path filter matching an exact key in the chosen spec's paths object (not a base URL, server URL, hostname, or full URL with a protocol such as https://api.example.com). Omit it (or pass a blank string) to generate the full SDK; null is not supported as omission. A path the spec does not contain returns 404.",
  })
  @IsOptional()
  @IsString()
  endpoint?: string;
}
