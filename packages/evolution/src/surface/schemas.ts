/** JSON Schema helpers for model-facing tool parameters. */

export type JsonSchema = Record<string, unknown>

export function objectSchema(
  properties: Record<string, JsonSchema> = {},
  required: readonly string[] = [],
): JsonSchema {
  return {
    type: 'object',
    properties,
    ...(required.length === 0 ? {} : { required }),
    additionalProperties: false,
  }
}

export function stringSchema(description?: string): JsonSchema {
  return { type: 'string', ...(description === undefined ? {} : { description }) }
}

export function integerSchema(description?: string): JsonSchema {
  return { type: 'integer', ...(description === undefined ? {} : { description }) }
}

export function enumSchema(values: readonly string[], description?: string): JsonSchema {
  return { type: 'string', enum: values, ...(description === undefined ? {} : { description }) }
}

export function arraySchema(items: JsonSchema, description?: string): JsonSchema {
  return { type: 'array', items, ...(description === undefined ? {} : { description }) }
}

export function emptyParameters(): JsonSchema {
  return objectSchema()
}
