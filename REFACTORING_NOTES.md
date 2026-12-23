# Federation Service Decomposition (#579)

## Status: In Progress - Phase 1 Complete

Decomposing 1,964-line `FederationService` into focused protocol and transport services with **zero behavior change**.

## Completed Extractions (Phase 1)

### 1. FederationTransportService ✓
- **Purpose**: HTTP/SSRF transport layer
- **Methods**: `fetchWithTimeout`, `postJsonWithTimeout`, `getJsonWithTimeout`, `awaitWithinDeadline`, `sleep`
- **Security**: All SSRF protections preserved verbatim
  - IP range blocking: loopback, private (10/8, 172.16/12, 192.168/16), link-local/metadata (169.254/16), CGNAT, multicast, reserved
  - DNS resolution before every fetch
  - Protocol restrictions: http(s) only
  - Redirect limit: MAX_SAFE_REDIRECTS = 5
  - Timeout enforcement with AbortSignal
  - Parent signal propagation for cancellation
- **Tests**: Comprehensive SSRF table-driven tests (9 blocked IP cases), timeout/cancellation scenarios
- **Lines**: ~220 service + ~300 test

### 2. StellarTomlService ✓
- **Purpose**: stellar.toml resolution with caching and bounded parsing
- **Methods**: `fetchToml`, `fetchTomlRecord`, `fetchAndCacheToml`, bounded parser with security guards
- **Security Guards**:
  - Size limit: 512KB (`TOML_MAX_BYTES`)
  - Depth limit: 64 levels (`TOML_MAX_DEPTH`)
  - Key-count limit: 10,000 keys (`TOML_MAX_KEYS`)
- **Cache**: `BoundedTtlMap` with configurable TTL (default 5min) and max entries (default 200)
- **In-flight de-duplication**: Prevents thundering herd on cache misses
- **Lines**: ~180 service
- **Dependencies**: FederationTransportService

### 3. FederationLookupService ✓
- **Purpose**: Federation protocol lookups
- **Methods**: `resolveFederation` (dispatcher), `reverseLookup` (G...→name*domain), `nameLookup` (name*domain→G...), `domainLookup`, `extractHomeDomain`
- **Input validation**: Stellar public key pattern, federation address pattern, domain pattern
- **Lines**: ~140 service
- **Dependencies**: FederationTransportService, StellarTomlService

## Module Registration ✓

Updated `federation.module.ts` with new providers:
```typescript
providers: [
  FederationTransportService,
  StellarTomlService,
  FederationLookupService,
  FederationService,
]
```

## Remaining Extractions (Phase 2)

### 4. StellarTomlMetadataService
- Asset metadata (`getAssetMetadata`)
- Home domain validation (`validateHomeDomain`)
- Structured TOML parsing (`getToml` with validation warnings)
- **Estimated lines**: ~150

### 5. SepSupportService
- SEP-1/6/10/24/31 endpoint detection (`getSepSupport`)
- HTTP endpoint probing (`probeEndpoint`)
- **Estimated lines**: ~200

### 6. TransferLinkBuilderService
- SEP-6/24/31 standards-compliant URL generation (`buildTransferRequestLink`)
- Amount/memo string preservation (no float conversion)
- **Estimated lines**: ~180

### 7. FederationDiagnosticsService
- End-to-end server diagnostics (`getServerDiagnostics`)
- Staged error classification (dns/toml/tls/http/timeout/schema/ssrf/redirects)
- URL redaction for copy-safe reports
- **Estimated lines**: ~320

### 8. Sep24DebuggerService
- SEP-24 interactive flow session walker (`debugSep24InteractiveFlow`)
- Timeline recording with diagnostic kinds
- Status polling with terminal states
- **Estimated lines**: ~220

### 9. FederationService Facade
- Thin delegation layer preserving all public method signatures
- Constructor injection of all 8 extracted services
- Remove moved private methods and helpers
- **Target lines**: ~200-300 (down from 1,964)

## Extraction Principles

✓ **Zero behavior change**: All moved code is verbatim (cut and paste, then adjust imports and `this` references)
✓ **Security first**: SSRF protections preserved exactly, tested at ≥95% coverage  
✓ **One commit per extraction layer**: Tests must be green at each step
✓ **Controller untouched**: FederationController has zero diffs (only injects FederationService)
✓ **DI framework**: NestJS with `@Injectable()` decorators
✓ **No new dependencies**: Only reorganization within the module

## Verification Commands

```bash
# Lint (zero errors)
npm run lint

# Type check (zero errors)
npm run typecheck

# Tests (all pass, count ≥ baseline)
npm test -- federation

# Build (DI boots, zero errors)
npm run build

# Line count tracking
wc -l apps/api/src/modules/federation/federation.service.ts
```

## Target Metrics

- **Before**: 1,964 lines in FederationService
- **After Phase 1**: 1,964 lines (unchanged - services extracted but facade not yet refactored)
- **After Phase 2**: ~200-300 lines (facade delegation only)
- **New services total**: ~1,700 lines distributed across 8 services
- **Test coverage**: ≥90% new services, ≥95% transport (security-critical)

## Git Strategy

- **Branch**: `refactor/decompose-federation-service-579`
- **Commits**: One per extraction layer (transport→toml→lookups→metadata→sep-support→transfer-links→diagnostics→sep24-debugger→facade)
- **PR**: Structured history showing incremental extraction with tests green at each commit
- **Status**: Phase 1 pushed to GitHub ✓

## Next Steps

1. Extract StellarTomlMetadataService + tests
2. Extract SepSupportService + tests
3. Extract TransferLinkBuilderService + tests
4. Extract FederationDiagnosticsService + tests
5. Extract Sep24DebuggerService + tests
6. Convert FederationService to delegation facade + facade tests
7. Run full CI checks locally (lint, typecheck, test, build, coverage)
8. Verify zero controller/foreign-module changes
9. Write PR description with method inventory table
10. Submit PR for review

## Safety Net

- All existing tests in `federation.service.spec.ts` (1,083 lines) remain unchanged
- These tests will verify the facade delegation behavior
- Each extracted service gets its own focused unit tests
- Characterization tests added for any previously uncovered behavior

## Findings

None yet. Any bugs or smells noticed during extraction will be recorded here but intentionally not fixed (behavior preservation constraint).

---

*Last updated: Extraction Phase 1 complete - 3/9 services extracted*
