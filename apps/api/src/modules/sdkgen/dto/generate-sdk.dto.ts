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
      'One path from the chosen spec, spelled exactly as the spec lists it. Omit it to generate the full SDK. A path the spec does not contain returns 404.',
  })
  @IsOptional()
  @IsString()
  endpoint?: string;
}
