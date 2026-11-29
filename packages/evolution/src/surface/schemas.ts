/** JSON Schema helpers for model-facing tool parameters. */

import { StoreFailure } from '../kernel/index.ts'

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

/** Platform tool schemas reject type arrays; nullable objects use oneOf. */
export function nullableObjectSchema(): JsonSchema {
  return { oneOf: [{ type: 'object' }, { type: 'null' }] }
}

/** Validate an operation input against its model-facing JSON Schema subset. */
export function validateInput(schema: JsonSchema, input: unknown, path = 'input'): void {
  const type = schema.type
  if (Array.isArray(type)) {
    if (type.some(item => item === 'null') && input === null) return
    const actual = type.find(item => item !== 'null')
    if (actual !== undefined) {
      validateInput({ ...schema, type: actual }, input, path)
      return
    }
  }
  if (type === 'null') return
  if (type === 'object') {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) throw invalid(path, 'must be an object')
    const record = input as Record<string, unknown>
    for (const key of Array.isArray(schema.required) ? schema.required : []) {
      if (!(key in record)) throw invalid(`${path}.${key}`, 'is required')
    }
    const properties = typeof schema.properties === 'object' && schema.properties !== null
      ? schema.properties as Record<string, JsonSchema>
      : {}
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) {
        if (!(key in properties)) throw invalid(`${path}.${key}`, 'is not allowed')
      }
    }
    for (const [key, value] of Object.entries(record)) {
      const child = properties[key]
      if (child !== undefined) validateInput(child, value, `${path}.${key}`)
    }
    return
  }
  if (type === 'array') {
    if (!Array.isArray(input)) throw invalid(path, 'must be an array')
    const items = schema.items
    if (typeof items === 'object' && items !== null) {
      for (let index = 0; index < input.length; index += 1) validateInput(items as JsonSchema, input[index], `${path}[${index}]`)
    }
    return
  }
  if (type === 'string') {
    if (typeof input !== 'string') throw invalid(path, 'must be a string')
  } else if (type === 'integer') {
    if (!Number.isInteger(input)) throw invalid(path, 'must be an integer')
  } else if (type === 'number') {
    if (typeof input !== 'number' || !Number.isFinite(input)) throw invalid(path, 'must be a number')
  } else if (type === 'boolean') {
    if (typeof input !== 'boolean') throw invalid(path, 'must be a boolean')
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(input)) throw invalid(path, 'is not one of the allowed values')
}

function invalid(path: string, reason: string): never {
  throw new StoreFailure('store-invalid-value', 'user', `${path} ${reason}`)
}
