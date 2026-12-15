import { describe, expect, it } from 'vitest';
import { createFakeSupabase } from '../../tenancy/__tests__/fake-postgrest';
import { createOrgScopedClient } from '../../tenancy/scoped-client';
import { archiveClient, deleteClientIfEmpty, unarchiveClient } from '../archive';
import { listClients } from '../store';

const ORG = 'org-acme';
const USER = '11111111-1111-4111-8111-111111111111';
const A = 'aaaa0000-0000-4000-8000-000000000001';
const B = 'aaaa0000-0000-4000-8000-000000000002';

const client = (id: string, name: string) => ({
  id,
  organization_id: ORG,
  name,
  legal_name: null,
  tax_id: null,
  name_key: name.toLowerCase(),
  status: 'active',
  services: [],
  archived_at: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

function setup() {
  const fake = createFakeSupabase({
    clients: [client(A, 'Alpha'), client(B, 'Beta')],
    sales_documents: [{ id: 's1', organization_id: ORG, client_id: B }],
  });
  return { fake, db: createOrgScopedClient(fake.client, ORG) };
}

describe('archive', () => {
  it('hides an archived client from the default list and brings it back', async () => {
    const { db } = setup();
    await archiveClient(db, { clientId: A, userId: USER });
    expect((await listClients(db)).map((c) => c.id)).toEqual([B]);
    expect((await listClients(db, { archived: 'only' })).map((c) => c.id)).toEqual([A]);
    expect(await listClients(db, { archived: 'include' })).toHaveLength(2);
    await unarchiveClient(db, { clientId: A, userId: USER });
    expect(await listClients(db)).toHaveLength(2);
  });

  it('deletes a client with nothing attached', async () => {
    const { db, fake } = setup();
    await deleteClientIfEmpty(db, { clientId: A });
    expect((fake.tables.clients ?? []).map((c) => c.id)).toEqual([B]);
  });

  it('refuses to delete a client with a quote and says what hangs', async () => {
    const { db, fake } = setup();
    await expect(deleteClientIfEmpty(db, { clientId: B })).rejects.toThrow(/cotizaciones o facturas/);
    expect(fake.tables.clients).toHaveLength(2);
  });
});
