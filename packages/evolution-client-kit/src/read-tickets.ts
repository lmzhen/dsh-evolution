/**
 * P1-4: the ONE read-ticket primitive. A read takes a ticket for its key; only the
 * newest ticket may write state. Replaces five hand-written copies.
 */
export interface ReadTickets {
  bump(key: string): number
  current(key: string): number
  isCurrent(key: string, ticket: number): boolean
}

export function createReadTickets(): ReadTickets {
  const tickets = new Map<string, number>()
  return {
    bump(key) {
      const next = (tickets.get(key) ?? 0) + 1
      tickets.set(key, next)
      return next
    },
    current(key) {
      return tickets.get(key) ?? 0
    },
    isCurrent(key, ticket) {
      return (tickets.get(key) ?? 0) === ticket
    },
  }
}
