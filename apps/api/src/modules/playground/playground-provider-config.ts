import { ConfigService } from '@nestjs/config';
import { ApiKeyProvider } from './entities/api-key.entity';

/**
 * Resolve the base URL for a provider.
 *
 * Extracted from `PlaygroundService#getProviderBaseUrl` so both the spec
 * ingestion service and the outbound proxy service share one implementation
 * instead of duplicating the provider → URL mapping.
 *
 * - `CUSTOM` providers use the origin stored on the user's API key row.
 * - `FLUXA` uses `FLUXA_API_URL` (may be unset → caller falls back to a
 *   bundled spec / mock response).
 * - `CROWDPAY` uses `CROWDPAY_API_URL` with a Railway default.
 */
export function resolveProviderBaseUrl(
  configService: ConfigService,
  provider: ApiKeyProvider,
  providerOrigin?: string | null,
): string | null {
  if (provider === ApiKeyProvider.CUSTOM) {
    return providerOrigin ?? null;
  }
  switch (provider) {
    case ApiKeyProvider.FLUXA:
      return configService.get<string>('FLUXA_API_URL') ?? null;
    case ApiKeyProvider.CROWDPAY:
      return configService.get<string>('CROWDPAY_API_URL') ?? 'https://crowdpay.up.railway.app';
  }
}
