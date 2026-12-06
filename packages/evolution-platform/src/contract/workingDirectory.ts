/**
 * The working-directory half of the family's platform contract.
 *
 * Hand-written Pick over the platform service type (the generated twin is
 * retired at 0.66).
 */
import type { WorkingDirectoryService } from '@deepseek-ai/dsh-working-directory'

export type WorkingDirectoryPort = Pick<WorkingDirectoryService, 'ensure'>
