import {
  CodeGenerator,
  GeneratorContext,
  METHODS_WITH_BODY,
  operationsFor,
  parameterExample,
  queryParameters,
  requestProperties,
  schemaExample,
} from './types';

function jsLiteral(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function lowerFirst(value: string): string {
  return value.charAt(0).toLowerCase() + value.slice(1);
}

function uniqueName(base: string, used: Set<string>): string {
  let name = base;
  for (let suffix = 2; used.has(name); suffix += 1) name = `${base}${suffix}`;
  used.add(name);
  return name;
}

export class JavaScriptGenerator implements CodeGenerator {
  generate(context: GeneratorContext): string {
    const { spec } = context;
    const baseUrl = spec.servers?.[0]?.url || 'https://api.example.com';
    let code = `import axios from 'axios';\n\nconst API_KEY = process.env.API_KEY ?? '';\n\n`;
    const usedNames = new Set<string>();

    for (const { path, method, operation } of operationsFor(context)) {
      const params = operation.parameters ?? [];
      const values = new Map(
        params.map((parameter) => [parameter.name, parameterExample(parameter)]),
      );
      const resolvedPath = path.replace(/\{([^}]+)\}/g, (_, name: string) =>
        String(values.get(name) ?? `{${name}}`),
      );
      const url = `${baseUrl}${resolvedPath}`;

      const query = queryParameters(operation);
      const queryOptions = query.length
        ? `, params: { ${query
            .map(
              (parameter) =>
                `${JSON.stringify(parameter.name)}: ${jsLiteral(values.get(parameter.name))}`,
            )
            .join(', ')} }`
        : '';
      const options = `{ headers: { Authorization: \`Bearer \${API_KEY}\` }${queryOptions} }`;

      const variable = uniqueName(lowerFirst(`${method}${path.replace(/[^a-zA-Z0-9]/g, ' ')}`.replace(/\s+/g, ' ').trim().split(/\s+/).map((p,i)=>i===0?p.toLowerCase():p.charAt(0).toUpperCase()+p.slice(1)).join('')) || 'response', usedNames);
      code += `// ${operation.summary || `${method.toUpperCase()} ${path}`}\n`;
      code += METHODS_WITH_BODY.has(method)
        ? `const ${variable} = await axios.${method}(${jsLiteral(url)}, ${this.body(operation, spec)}, ${options});\n`
        : `const ${variable} = await axios.${method}(${jsLiteral(url)}, ${options});\n`;
      code += `console.log(${variable}.data);\n\n`;
    }

    return code.trim();
  }

  private body(operation: import('./types').OpenApiOperation, spec: import('./types').OpenApiSpec): string {
    const props = requestProperties(operation, spec);
    return `{ ${Object.entries(props)
      .map(([key, schema]) => `${JSON.stringify(key)}: ${jsLiteral(schemaExample(schema))}`)
      .join(', ')} }`;
  }
}
