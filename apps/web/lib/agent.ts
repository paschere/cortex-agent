import 'server-only';
import { createIntegrationsClient } from '@cortex/agent-tools';
import type { RetrievalObservation, ToolContext, ToolSurface } from '@cortex/agent-tools';
import { type UUID, logger } from '@cortex/core';
import { enqueueJob } from './jobs';
import { getOrgScopedClient } from './supabase/service';

/**
 * The context every tool runs with.
 *
 * `organizationId` is required and there is no default. That is the whole
 * design: a caller that cannot say which workspace it is acting for has no
 * business running a tool, and an interactive route always knows
 * (`user.organization.id`) while an unattended one must read it off the row it
 * was handed (the routine, the document, the sync state). Making it optional
 * would mean picking a fallback, and every fallback here is somebody else's
 * data.
 *
 * `db` is the scoped handle, so tools keep writing plain queries and get the
 * workspace filter for free.
 */
export function buildToolContext(opts: {
  organizationId: string;
  userId: UUID;
  agentId: UUID;
  conversationId?: UUID;
  surface?: ToolSurface;
  signal?: AbortSignal;
  /** Ceiling on Brain Knowledge retrieval for this turn. See ToolContext. */
  kbSpaceIds?: string[];
  /** Watches what retrieval really returned, losers included. See ToolContext. */
  onRetrieval?: (observation: RetrievalObservation) => void;
}): ToolContext {
  const db = getOrgScopedClient(opts.organizationId);
  return {
    organizationId: opts.organizationId,
    userId: opts.userId,
    agentId: opts.agentId,
    conversationId: opts.conversationId,
    surface: opts.surface,
    db,
    integrations: createIntegrationsClient(db, opts.userId, logger),
    logger,
    // Passed through verbatim, INCLUDING an empty array: `[]` means "no space
    // at all" and `undefined` means "no restriction", and collapsing the two
    // would turn the tightest restriction into none.
    kbSpaceIds: opts.kbSpaceIds,
    onRetrieval: opts.onRetrieval,
    // La cola, para las herramientas que hacen algo que no cabe en un turno.
    // Va aquí y no importada dentro del paquete porque el paquete no puede
    // alcanzar la aplicación; ver la nota en ToolContext. Este es el ÚNICO
    // sitio que la ata, así que el día que la cola cambie de implementación no
    // hay ninguna herramienta que enterarse.
    enqueueJob,
    // Invitar a alguien (`team.invite`): la misma función que la pantalla
    // «Personas», con su tope de asientos. Import dinámico porque arrastra
    // better-auth y la conexión a la base, que ninguna otra herramienta pide, y
    // este archivo lo importan decenas de rutas y pruebas. Ver ToolContext.
    inviteTeamMember: async (input) => {
      const { inviteForActor } = await import('./team/invite-for-actor');
      return inviteForActor({
        organizationId: opts.organizationId,
        actorDirectoryId: opts.userId,
        ...input,
      });
    },
    // Invitar usuarios externos de una app (`apps.invite_users`): el correo lo
    // manda la aplicación web. Import dinámico: arrastra Resend y las plantillas.
    sendAppInvitations: async (input) => {
      const { sendAppInvitations } = await import('./apps/invitations');
      return sendAppInvitations(db, input.appId, input.userIds);
    },
    // Los bytes de un archivo de un campo `file` (gdrive.upload_file). Import
    // dinámico: arrastra pg, que casi ninguna ruta de herramientas necesita.
    readStoredFile: async (url) => {
      const { readStoredFileByUrl } = await import('./stored-file');
      return readStoredFileByUrl(opts.organizationId, url);
    },
    // Un correo con adjuntos (`package.send`: el paquete contable en PDF).
    // Import dinámico: Resend sólo lo pide esta herramienta.
    sendDocumentEmail: async (input) => {
      const { sendEmail } = await import('./email');
      return sendEmail({
        to: input.to,
        subject: input.subject,
        text: input.text,
        attachments: input.attachments.map((a) => ({
          filename: a.filename,
          contentBase64: Buffer.from(a.bytes).toString('base64'),
          contentType: a.contentType,
        })),
      });
    },
    signal: opts.signal,
  };
}
