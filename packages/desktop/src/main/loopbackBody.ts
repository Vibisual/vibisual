import { LOOPBACK_REQUEST_MAX_BYTES, LOOPBACK_TOTAL_MAX_BYTES } from '@vibisual/shared';
import { LoopbackBodyBudget as CoreBudget, type LoopbackBodyLimits } from './loopbackBodyCore';

export { readLoopbackBody, type LoopbackBodyLimits } from './loopbackBodyCore';

/**
 * Hook/control ingress only. Media uploads have separate IPC routes and their existing limits.
 * The per-request limit is the shared constant the routes behind this door derive their own limits from (§5.13 (R-10)).
 */
export const LOOPBACK_BODY_LIMITS: LoopbackBodyLimits = { requestBytes: LOOPBACK_REQUEST_MAX_BYTES, totalBytes: LOOPBACK_TOTAL_MAX_BYTES };

export class LoopbackBodyBudget extends CoreBudget {
  constructor(limits: LoopbackBodyLimits = LOOPBACK_BODY_LIMITS) { super(limits); }
}
