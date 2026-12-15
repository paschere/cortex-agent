import { randomBytes } from 'node:crypto';
import { requireSession } from '@/lib/session';
import { getEnv } from '@cortex/core';
import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';

const ALL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/directory.readonly',
  'https://www.googleapis.com/auth/contacts.readonly',
] as const satisfies string[];

const SCOPE_PRESETS: Record<string, string[]> = {
  gmail: [
    'https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/gmail.compose',
  ],
  drive: ['https://www.googleapis.com/auth/drive.readonly'],
  // OPCIONAL: «Permitir que Cortex guarde archivos en tu Drive» (gdrive.upload_file).
  // Se pide `drive` completo y no `drive.file` porque `drive.file` sólo alcanza
  // archivos y carpetas que la app creó o que la persona abrió con el selector de
  // Google; las carpetas donde se guardan los documentos las crea la empresa a
  // mano y para Google son «ajenas» a la app (404). `drive` es un alcance
  // RESTRINGIDO: mientras la app de Google no esté verificada, sólo lo conceden
  // los usuarios de prueba (máx. 100) y se ve la advertencia de «app no
  // verificada». Por eso NO está en ALL_SCOPES ni se pide en el inicio de sesión:
  // quien no pulsa esto no tiene que reconectar nada. Se pide junto a
  // drive.readonly para que las herramientas de lectura sigan encontrando su
  // permiso por nombre.
  drive_write: [
    'https://www.googleapis.com/auth/drive.readonly',
    'https://www.googleapis.com/auth/drive',
  ],
  calendar: [
    'https://www.googleapis.com/auth/calendar.events',
    'https://www.googleapis.com/auth/calendar.readonly',
  ],
  sheets: [
    'https://www.googleapis.com/auth/spreadsheets.readonly',
    'https://www.googleapis.com/auth/spreadsheets',
  ],
  people: [
    'https://www.googleapis.com/auth/directory.readonly',
    'https://www.googleapis.com/auth/contacts.readonly',
  ],
  all: ALL_SCOPES,
};

export async function GET(req: NextRequest) {
  await requireSession();
  const url = new URL(req.url);
  const preset = url.searchParams.get('preset') ?? 'all';
  const requested: string[] = SCOPE_PRESETS[preset] ?? ALL_SCOPES;
  const state = randomBytes(16).toString('hex');
  const cookieStore = await cookies();
  cookieStore.set('g_oauth_state', state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 600,
  });

  const env = getEnv();
  const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  auth.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  auth.searchParams.set('redirect_uri', env.GOOGLE_REDIRECT_URI);
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('access_type', 'offline');
  auth.searchParams.set('include_granted_scopes', 'true');
  // «select_account»: deja elegir OTRA cuenta de Google al agregar una más
  // (`?add=1` sólo describe la intención; el flujo es el mismo).
  auth.searchParams.set('prompt', 'consent select_account');
  auth.searchParams.set('state', state);
  auth.searchParams.set('scope', requested.join(' '));
  return NextResponse.redirect(auth);
}
