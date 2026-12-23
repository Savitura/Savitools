import { spawn, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { GoGenerator } from './go.generator';
import { OpenApiSpec } from './types';

const spec: OpenApiSpec = {
  servers: [{ url: 'https://api.example.com' }],
  paths: {
    '/items/{id}': {
      get: {
        summary: 'Read item',
        parameters: [
          { name: 'id', in: 'path', example: 'a"b/c' },
          { name: 'q', in: 'query', example: 'a b&c/d' },
        ],
        responses: {
          '200': {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['id'],
                  properties: {
                    id: { type: 'string' },
                    'user-id': { type: 'string' },
                    '2fa': { type: 'boolean' },
                  },
                },
              },
            },
          },
        },
      },
      post: {
        summary: 'Create item',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  note: { type: 'string', example: "a'b\\c<tag>" },
                  count: { type: 'integer', example: 0 },
                },
              },
            },
          },
        },
      },
    },
  },
};

const bodyContent = {
  'application/json': {
    schema: { type: 'object', properties: { name: { type: 'string' } } },
  },
};

describe('GoGenerator', () => {
  const generator = new GoGenerator();

  it('imports only the packages required by the operations', () => {
    const output = generator.generate({ spec });

    expect(output).toContain(
      'import (\n\t"bytes"\n\t"encoding/json"\n\t"fmt"\n\t"net/http"\n\t"net/url"\n\t"os"\n)',
    );
  });

  it('escapes path values for Go strings and passes query values unescaped to url.Values', () => {
    const output = generator.generate({ spec });

    expect(output).toContain('reqURL := "https://api.example.com/items/a\\"b/c"');
    expect(output).toContain('params.Set("q", "a b&c/d")');
    expect(output).toContain('reqURL += "?" + params.Encode()');
    expect(output).toContain('req.Header.Set("Authorization", "Bearer "+apiKey)');
    expect(output).toContain('req.Header.Set("Content-Type", "application/json")');
  });

  it('serializes JSON request bodies as escaped Go string literals', () => {
    const output = generator.generate({ spec });

    expect(output).toContain(
      String.raw`bytes.NewBufferString("{\"note\":\"a'b\\\\c<tag>\",\"count\":0}")`,
    );
  });

  it('emits response structs with sanitized Go field names', () => {
    const output = generator.generate({ spec });

    expect(output).toContain('type GetItemsIdResponse struct');
    expect(output).toContain('Id string `json:"id"`');
    expect(output).toContain('UserId string `json:"user-id"`');
    expect(output).toContain('Field2fa bool `json:"2fa"`');
  });

  it('emits a body for any operation that declares requestBody content', () => {
    const output = generator.generate({
      spec: {
        paths: {
          '/x': {
            get: { requestBody: { content: bodyContent } },
            delete: { requestBody: { content: bodyContent } },
            post: {},
            put: {},
            patch: {},
          },
        },
      },
    });

    expect(output.match(/bytes\.NewBufferString/g)).toHaveLength(2);
    expect(output).not.toContain('bytes.NewBufferString("{}")');
  });
});

describe('GoGenerator dependencies (#761)', () => {
  // The SDK Generator page tells Go users there is nothing to `go get`; every
  // import in the generated sample must therefore be a standard-library package.
  const STANDARD_LIBRARY = new Set(['bytes', 'encoding/json', 'fmt', 'net/http', 'net/url', 'os']);

  it.each(['fluxa', 'crowdpay'])(
    'imports only the standard library for the bundled %s spec',
    (name) => {
      const bundled = JSON.parse(
        fs.readFileSync(path.join(__dirname, '..', 'specs', `${name}.json`), 'utf8'),
      ) as OpenApiSpec;
      const output = new GoGenerator().generate({ spec: bundled });

      const block = /^import \(\n([\s\S]*?)\n\)/m.exec(output);
      expect(block).not.toBeNull();
      const imports = block![1].split('\n').map((line) => line.trim().replace(/^"|"$/g, ''));
      expect(imports.length).toBeGreaterThan(0);
      for (const pkg of imports) {
        expect(STANDARD_LIBRARY).toContain(pkg);
      }
    },
  );
});

describe('GoGenerator response decode error handling (#773)', () => {
  const generator = new GoGenerator();
  const fixtureSpec = (baseUrl: string): OpenApiSpec => ({
    servers: [{ url: baseUrl }],
    paths: {
      '/items/{id}': {
        get: {
          summary: 'Read item',
          parameters: [
            { name: 'id', in: 'path', example: 'item-1' },
            { name: 'q', in: 'query', example: 'details' },
          ],
          responses: {
            '200': {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['id'],
                    properties: {
                      id: { type: 'string' },
                      'user-id': { type: 'string' },
                      '2fa': { type: 'boolean' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  const hasGo = spawnSync('go', ['version'], { stdio: 'ignore' }).status === 0;
  const itWithGo = hasGo ? it : it.skip;

  async function runGeneratedSample(
    responseBody: string,
    statusCode = 200,
  ): Promise<{
    code: number | null;
    stdout: string;
    stderr: string;
    gofmtStatus: number | null;
    gofmtStderr: string;
  }> {
    const server = http.createServer((_req, res) => {
      res.writeHead(statusCode, { 'Content-Type': 'application/json' });
      res.end(responseBody);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'savitools-go-773-'));

    try {
      const address = server.address();
      if (!address || typeof address === 'string') {
        throw new Error('Failed to bind local fixture server');
      }
      const generated = generator.generate({
        spec: fixtureSpec(`http://127.0.0.1:${address.port}`),
      });
      const mainFile = path.join(tmpDir, 'main.go');
      fs.writeFileSync(mainFile, `${generated}\n`, 'utf8');

      // Use `gofmt -e` to verify Go syntax without enforcing unrelated struct-tag alignment.
      const gofmt = spawnSync('gofmt', ['-e', mainFile], { encoding: 'utf8' });
      const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
        (resolve, reject) => {
          const child = spawn('go', ['run', mainFile], {
            cwd: tmpDir,
            env: { ...process.env, API_KEY: 'local-fixture-key' },
          });
          let stdout = '';
          let stderr = '';
          child.stdout.on('data', (chunk: Buffer) => {
            stdout += chunk.toString('utf8');
          });
          child.stderr.on('data', (chunk: Buffer) => {
            stderr += chunk.toString('utf8');
          });
          child.on('error', reject);
          child.on('close', (code) => resolve({ code, stdout, stderr }));
        },
      );

      return {
        ...result,
        gofmtStatus: gofmt.status,
        gofmtStderr: gofmt.stderr ?? '',
      };
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  it('checks json.Decoder errors before closing and printing decoded output', () => {
    const output = generator.generate({ spec });

    expect(output).toContain(
      [
        '\t\tvar data GetItemsIdResponse',
        '\t\tif err := json.NewDecoder(resp.Body).Decode(&data); err != nil {',
        '\t\t\tresp.Body.Close()',
        '\t\t\tfmt.Fprintf(os.Stderr, "failed to decode response: %v\\n", err)',
        '\t\t\tos.Exit(1)',
        '\t\t}',
        '\t\tresp.Body.Close()',
        '\t\tfmt.Println(data)',
      ].join('\n'),
    );
    expect(output).not.toMatch(/^\s*json\.NewDecoder\(resp\.Body\)\.Decode\(&data\)$/m);
    expect(output).toContain('\t\tfmt.Println(resp.Status)\n\t\tresp.Body.Close()\n');
  });

  it.each(['fluxa', 'crowdpay'])('guards every JSON decode call in the bundled %s spec', (name) => {
    const bundled = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'specs', `${name}.json`), 'utf8'),
    ) as OpenApiSpec;
    const output = generator.generate({ spec: bundled });
    const totalDecodes = output.match(/json\.NewDecoder\(resp\.Body\)\.Decode\(&data\)/g) ?? [];
    const checkedDecodes =
      output.match(
        /if err := json\.NewDecoder\(resp\.Body\)\.Decode\(&data\); err != nil \{\n\t\t\tresp\.Body\.Close\(\)\n\t\t\tfmt\.Fprintf\(os\.Stderr, "failed to decode response: %v\\n", err\)\n\t\t\tos\.Exit\(1\)\n\t\t\}/g,
      ) ?? [];

    expect(totalDecodes.length).toBeGreaterThan(0);
    expect(checkedDecodes).toHaveLength(totalDecodes.length);
  });

  itWithGo(
    'prints decoded output for a valid JSON fixture',
    async () => {
      const result = await runGeneratedSample('{"id":"item-1","user-id":"user-42","2fa":true}');

      expect(result.gofmtStatus).toBe(0);
      expect(result.gofmtStderr).toBe('');
      expect(result.code).toBe(0);
      expect(result.stdout.trim()).toBe('{item-1 user-42 true}');
      expect(result.stderr).toBe('');
    },
    30000,
  );

  itWithGo(
    'fails loudly without printing output for a malformed JSON fixture',
    async () => {
      const result = await runGeneratedSample('{"id":');

      expect(result.gofmtStatus).toBe(0);
      expect(result.code).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('failed to decode response:');
    },
    30000,
  );

  itWithGo(
    'fails loudly without printing output for an empty response body fixture',
    async () => {
      const result = await runGeneratedSample('');

      expect(result.gofmtStatus).toBe(0);
      expect(result.code).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('failed to decode response: EOF');
    },
    30000,
  );
});
