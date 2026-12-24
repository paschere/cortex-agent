import { JOB_FUNCTIONS, JOB_FUNCTION_PROFILES } from '@cortex/agent-tools/src/briefing/my-day';

/**
 * Las funciones (0261) como opciones de un selector: id, nombre y a quién le
 * sirve. Se arman en el servidor y bajan como props, para que ningún componente
 * de cliente tenga que conocer los perfiles.
 */
export const JOB_FUNCTION_OPTIONS: ReadonlyArray<{ id: string; label: string; who: string }> =
  JOB_FUNCTIONS.filter((f) => f !== 'general').map((f) => ({
    id: f,
    label: JOB_FUNCTION_PROFILES[f].label,
    who: JOB_FUNCTION_PROFILES[f].who,
  }));
