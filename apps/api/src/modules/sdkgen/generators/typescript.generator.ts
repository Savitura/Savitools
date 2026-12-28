import {
  CodeGenerator,
  GeneratorContext,
  JsonSchema,
  METHODS_WITH_BODY,
  OpenApiOperation,
  OpenApiSpec,
  isObjectSchema,
  operationsFor,
  parameterExample,
  queryParameters,
  requestProperties,
  allocateResponseTypeNames,
  responseNameKey,
  responseSchema,
  responseTypeName,
  schemaExample,
  schemaToTypeScript,
} from './types';

function tsLiteral(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function lowerFirst(value: string): string {
  return value.charAt(0).toLowerCase() + value.slice(1);
}

/** `base`, or `base2`, `base3`… when an earlier operation already used it. */
function uniqueName(base: string, used: Set<string>): string {
  let name = base;
  for (let suffix = 2; used.has(name); suffix += 1) name = `${base}${suffix}`;
  used.add(name);
  return name;
}

export class TypeScriptGenerator implements CodeGenerator {
  generate(context: GeneratorContext): string {
    const { spec } = context;
    const baseUrl = spec.servers?.[0]?.url || 'https://api.example.com';
    let code = `import axios from 'axios';\n\nconst API_KEY = process.env.API_KEY ?? '';\n\n`;
    const emittedTypes = new Set<string>();
    const usedNames = new Set<string>();
    const operations = operationsFor(context);
    const allocatedTypeNames = allocateResponseTypeNames(operations, spec);

    for (const { path, method, operation } of operations) {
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
                `${JSON.stringify(parameter.name)}: ${tsLiteral(values.get(parameter.name))}`,
            )
            .join(', ')} }`
        : '';
      const options = `{ headers: { Authorization: \`Bearer \${API_KEY}\` }${queryOptions} }`;

      const response = responseSchema(operation, spec);
      const typeName =
        allocatedTypeNames.get(responseNameKey(method, path)) ?? responseTypeName(method, path);
      if (response && !emittedTypes.has(typeName)) {
        emittedTypes.add(typeName);
        code += isObjectSchema(response, spec)
          ? this.interface(typeName, response, spec)
          : `type ${typeName} = ${schemaToTypeScript(response, spec)};\n\n`;
      }

      // Each operation gets its own binding so the snippet stays valid when a
      // spec has several operations, and the response type goes on axios's
      // type parameter: it describes `.data`, not the AxiosResponse wrapper.
      const variable = uniqueName(lowerFirst(typeName), usedNames);
      const typeArgument = response ? `<${typeName}>` : '';
      code += `// ${operation.summary || `${method.toUpperCase()} ${path}`}\n`;
      code += METHODS_WITH_BODY.has(method)
        ? `const ${variable} = await axios.${method}${typeArgument}(${tsLiteral(url)}, ${this.body(operation, spec)}, ${options});\n`
        : `const ${variable} = await axios.${method}${typeArgument}(${tsLiteral(url)}, ${options});\n`;
      code += `console.log(${variable}.data);\n\n`;
    }

    return code.trim();
  }

  private interface(name: string, schema: JsonSchema, spec: OpenApiSpec): string {
    const required = new Set(schema.required ?? []);
    const lines = Object.entries(schema.properties ?? {}).map(
      ([key, value]) =>
        `  ${JSON.stringify(key)}${required.has(key) ? '' : '?'}: ${schemaToTypeScript(value, spec)};`,
    );
    return `interface ${name} {\n${lines.join('\n')}\n}\n\n`;
  }

  private body(operation: OpenApiOperation, spec: OpenApiSpec): string {
    const props = requestProperties(operation, spec);
    return `{ ${Object.entries(props)
      .map(([key, schema]) => `${JSON.stringify(key)}: ${tsLiteral(schemaExample(schema))}`)
      .join(', ')} }`;
  }
}
