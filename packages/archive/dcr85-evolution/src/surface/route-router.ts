/** Platform route adapter: exact method/path routing over the operation table. */

import { StoreFailure } from '../kernel/index.ts'
import type { OperationId } from './registry.ts'
import { OperationRegistry, type RouteRequest } from './registry.ts'

export class RouteRouter<Context> {
  private readonly routes = new Map<string, OperationId>()

  constructor(
    private readonly registry: OperationRegistry<Context>,
    private readonly invoke: (operation: OperationId, input: unknown) => Promise<unknown>,
  ) {
    for (const route of registry.project().routes) {
      this.routes.set(`${route.method} ${route.path}`, route.operation)
    }
  }

  async dispatch<Request extends RouteRequest>(request: Request): Promise<{ readonly operation: OperationId; readonly result: unknown }> {
    const operationId = this.routes.get(`${request.method} ${request.path}`)
    if (operationId === undefined) throw new StoreFailure('store-invalid-value', 'user', `unknown route: ${request.method} ${request.path}`)
    const operation = this.registry.get(operationId)
    if (operation === undefined) throw new StoreFailure('store-invalid-value', 'bug', `operation missing from route: ${operationId}`)
    let input: unknown
    if (operation.parseRoute !== undefined) {
      input = operation.parseRoute(request)
    } else if (request.body !== undefined) {
      if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
        throw new StoreFailure('store-invalid-value', 'user', `route body must be an object: ${request.method} ${request.path}`)
      }
      input = request.body
    } else if (request.query !== undefined && Object.keys(request.query).length > 0) {
      throw this.unexpectedInput(request)
    } else {
      input = {}
    }
    return { operation: operationId, result: await this.invoke(operationId, input) }
  }

  private unexpectedInput(request: RouteRequest): never {
    throw new StoreFailure('store-invalid-value', 'user', `route takes no query/body: ${request.method} ${request.path}`)
  }
}
