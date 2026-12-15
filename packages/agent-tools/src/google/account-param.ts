import { z } from 'zod';

/**
 * El parámetro opcional que las herramientas de LECTURA de Google aceptan para
 * apuntar a una cuenta concreta cuando la persona tiene varias conectadas (o la
 * empresa compartió una). Sin él se usa la cuenta principal.
 */
export const googleAccountParam = z
  .string()
  .optional()
  .describe('Email of the connected Google account to use; omit for the main one');
