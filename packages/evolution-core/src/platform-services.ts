/**
 * The platform/family service table and the host-side absence projection.
 *
 * G6: the hand-written table is gone. Membership is generated from the C1
 * capability graph; `platform-services.generated.ts` is the only list N10/N10b,
 * the C3 projection and doctor read.
 * @module @deepseek-ai/dsh-evolution-core
 */
export {
  PLATFORM_SERVICE_PROBES,
  absentHostServices,
  type PlatformServiceProbe,
} from './platform-services.generated.ts'
