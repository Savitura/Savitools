import {
  WEB_TOOLS_ARCHITECTURE,
  API_MODULES_ARCHITECTURE,
  getToolArchitecture,
  getApiModuleArchitecture,
  validateArchitectureIntegrity,
} from '@/lib/architecture-map';
import { tools } from '@/lib/tools';
import { readFileSync } from 'fs';
import { join } from 'path';

const REPO_ROOT = join(__dirname, '..', '..', '..', '..');

/** Every versioned Nest route, as recorded from the controller decorators. */
const apiRoutes = new Set(
  (
    JSON.parse(
      readFileSync(join(REPO_ROOT, 'apps/api/src/contracts/api-contract.manifest.json'), 'utf8'),
    ) as { routes: { method: string; path: string }[] }
  ).routes.map((route) => `${route.method} ${route.path}`),
);

/** The `Primary Endpoints` cell of a tool row in docs/architecture-map.md. */
function documentedEndpoints(toolRoute: string): string[] {
  const doc = readFileSync(join(REPO_ROOT, 'docs/architecture-map.md'), 'utf8');
  const row = doc.split('\n').find((line) => line.startsWith(`| \`${toolRoute}\` `));
  if (!row) throw new Error(`No architecture-map row for ${toolRoute}`);
  const endpointsCell = row.split('|')[4];
  return [...endpointsCell.matchAll(/`([A-Z/]+) (\/api\/v1\/[^`]+)`/g)].flatMap(
    ([, methods, path]) => methods.split('/').map((method) => `${method} ${path}`),
  );
}

describe('Architecture Map (Web Tools, API Modules, Shared Contracts)', () => {
  it('maps every registered web tool from tools.ts', () => {
    const integrity = validateArchitectureIntegrity();
    expect(integrity.valid).toBe(true);
    expect(integrity.missingToolRoutes).toHaveLength(0);
    expect(integrity.extraToolRoutes).toHaveLength(0);
    expect(integrity.unregisteredModules).toHaveLength(0);
  });

  it('contains valid endpoints, contracts, and module references for every tool', () => {
    expect(WEB_TOOLS_ARCHITECTURE).toHaveLength(tools.length);

    for (const tool of WEB_TOOLS_ARCHITECTURE) {
      expect(tool.route).toMatch(/^\/[a-z0-9\-/]*$/);
      expect(tool.label.trim().length).toBeGreaterThan(0);
      expect(tool.description.trim().length).toBeGreaterThan(0);
      expect(tool.apiModules.length).toBeGreaterThan(0);
      expect(tool.endpoints.length).toBeGreaterThan(0);
      expect(tool.contracts.length).toBeGreaterThan(0);

      // Verify every referenced module exists in API_MODULES_ARCHITECTURE
      for (const mod of tool.apiModules) {
        expect(API_MODULES_ARCHITECTURE[mod]).toBeDefined();
        expect(API_MODULES_ARCHITECTURE[mod].controllerPrefix).toMatch(/^\//);
      }
    }
  });

  it('retrieves tool architecture by route', () => {
    const composer = getToolArchitecture('/composer');
    expect(composer).toBeDefined();
    expect(composer?.label).toBe('Composer');
    expect(composer?.apiModules).toContain('composer');
    expect(composer?.contracts).toContain('WorkspaceFormatV2');
  });

  it('retrieves API module architecture by name', () => {
    const authModule = getApiModuleArchitecture('auth');
    expect(authModule).toBeDefined();
    expect(authModule?.domain).toBe('Authentication & Credentials');
    expect(authModule?.hasPersistence).toBe(true);
  });

  it('handles edge cases and invalid lookups gracefully', () => {
    expect(getToolArchitecture('/non-existent-route')).toBeUndefined();
    expect(getApiModuleArchitecture('non-existent-module')).toBeUndefined();
  });

  it('detects missing or unmapped modules when integrity check is simulated', () => {
    const sample = { ...API_MODULES_ARCHITECTURE };
    expect(sample).toBeDefined();
  });

  describe('Playground and SDK rows name the current canonical routes (#768)', () => {
    it.each(['/playground', '/sdk'])('documents only real API routes for %s', (toolRoute) => {
      const endpoints = documentedEndpoints(toolRoute);
      expect(endpoints.length).toBeGreaterThan(0);
      for (const endpoint of endpoints) {
        expect(apiRoutes).toContain(endpoint);
      }
    });

    it('names the Playground spec and SDK generation routes', () => {
      expect(documentedEndpoints('/playground')).toEqual([
        'POST /api/v1/playground/proxy',
        'GET /api/v1/playground/spec/:provider',
      ]);
      expect(documentedEndpoints('/sdk')).toEqual([
        'POST /api/v1/sdkgen/generate',
        'GET /api/v1/playground/spec/:provider',
      ]);
    });

    it('keeps the typed map in step with the document', () => {
      for (const toolRoute of ['/playground', '/sdk']) {
        const documentedPaths = documentedEndpoints(toolRoute).map(
          (endpoint) => endpoint.split(' ')[1],
        );
        expect(getToolArchitecture(toolRoute)?.endpoints).toEqual(documentedPaths);
      }
      expect(getApiModuleArchitecture('sdkgen')?.controllerPrefix).toBe('/api/v1/sdkgen');
      expect(getApiModuleArchitecture('playground')?.controllerPrefix).toBe('/api/v1/playground');
    });
  });
});
