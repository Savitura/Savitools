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
  schemaToPython,
} from './types';

/**
 * Python source for a JSON value. JSON's `true`, `false` and `null` are not
 * Python names, so they become `True`, `False` and `None`, recursively inside
 * lists and dicts. A string keeps its JSON escaping: every escape JSON.stringify
 * emits (\", \\, \n, \uXXXX, ...) means the same inside a double-quoted
 * Python string, so no further escaping is applied.
 */
function pyLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? JSON.stringify(value) : 'None';
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(pyLiteral).join(', ')}]`;
  if (typeof value === 'object') {
    // Like JSON, keys whose value is undefined are left out.
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => `${pyLiteral(key)}: ${pyLiteral(item)}`);
    return `{${entries.join(', ')}}`;
  }
  return pyLiteral(String(value));
}

// prettier-ignore
const PY_KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break',
  'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for',
  'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not',
  'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
]);

/** True when `key` can be written as a class-body field name unchanged. */
function isPyIdentifier(key: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && !PY_KEYWORDS.has(key);
}

interface TypedDictField {
  key: string;
  type: string;
}

/**
 * Emits one TypedDict that keeps every key exactly as serialized. The class
 * syntax is used when all keys are valid identifiers; otherwise the functional
 * syntax, which accepts arbitrary string keys such as "user-id".
 */
function emitTypedDict(name: string, fields: TypedDictField[], total: boolean): string {
  const totalArg = total ? '' : ', total=False';
  if (fields.every((field) => isPyIdentifier(field.key))) {
    const body = fields.length
      ? fields.map((field) => `    ${field.key}: ${field.type}`).join('\n')
      : '    pass';
    return `class ${name}(TypedDict${totalArg}):\n${body}\n\n`;
  }
  const entries = fields.map((field) => `${pyLiteral(field.key)}: ${field.type}`).join(', ');
  return `${name} = TypedDict(${JSON.stringify(name)}, {${entries}}${totalArg})\n\n`;
}

export class PythonGenerator implements CodeGenerator {
  generate(context: GeneratorContext): string {
    const { spec } = context;
    const baseUrl = spec.servers?.[0]?.url || 'https://api.example.com';
    let code = `import os\nimport requests\nfrom typing import Any, Dict, List, Optional, TypedDict\n\nAPI_KEY = os.environ.get("API_KEY", "")\nheaders = {"Authorization": f"Bearer {API_KEY}"}\n\n`;
    const emittedTypes = new Set<string>();
    const operations = operationsFor(context);
    const allocatedTypeNames = allocateResponseTypeNames(operations, spec);

    for (const { path, method, operation } of operations) {
      const values = new Map(
        (operation.parameters ?? []).map((parameter) => [
          parameter.name,
          parameterExample(parameter),
        ]),
      );
      const resolvedPath = path.replace(/\{([^}]+)\}/g, (_, name: string) =>
        String(values.get(name) ?? `{${name}}`),
      );
      const url = `${baseUrl}${resolvedPath}`;

      const query = queryParameters(operation);
      const queryText = query.length
        ? `, params={${query
            .map(
              (parameter) =>
                `${pyLiteral(parameter.name)}: ${pyLiteral(values.get(parameter.name))}`,
            )
            .join(', ')}}`
        : '';
      const bodyText = METHODS_WITH_BODY.has(method) ? `, json=${this.body(operation, spec)}` : '';

      const response = responseSchema(operation, spec);
      const typeName =
        allocatedTypeNames.get(responseNameKey(method, path)) ?? responseTypeName(method, path);
      if (response && !emittedTypes.has(typeName)) {
        emittedTypes.add(typeName);
        code += isObjectSchema(response, spec)
          ? this.typedDict(typeName, response, spec)
          : `${typeName} = ${schemaToPython(response, spec)}\n\n`;
      }

      code += `# ${operation.summary || `${method.toUpperCase()} ${path}`}\n`;
      code += `response = requests.${method}(${pyLiteral(url)}, headers=headers${queryText}${bodyText})\n`;
      code += response
        ? `data: ${typeName} = response.json()\nprint(data)\n\n`
        : `response.raise_for_status()\n\n`;
    }

    return code.trim();
  }

  private typedDict(name: string, schema: JsonSchema, spec: OpenApiSpec): string {
    const requiredKeys = new Set(schema.required ?? []);
    const required: TypedDictField[] = [];
    const optional: TypedDictField[] = [];
    for (const [key, value] of Object.entries(schema.properties ?? {})) {
      const field = { key, type: schemaToPython(value, spec) };
      (requiredKeys.has(key) ? required : optional).push(field);
    }

    if (!required.length) return emitTypedDict(name, optional, false);
    if (!optional.length) return emitTypedDict(name, required, true);

    // Mixed requiredness: required keys in a total base, optional in a
    // total=False base, combined by a final class (works on Python 3.9+).
    return (
      emitTypedDict(`_${name}Required`, required, true) +
      emitTypedDict(`_${name}Optional`, optional, false) +
      `class ${name}(_${name}Required, _${name}Optional):\n    pass\n\n`
    );
  }

  private body(operation: OpenApiOperation, spec: OpenApiSpec): string {
    return `{${Object.entries(requestProperties(operation, spec))
      .map(([key, schema]) => `${pyLiteral(key)}: ${pyLiteral(schemaExample(schema))}`)
      .join(', ')}}`;
  }
}
