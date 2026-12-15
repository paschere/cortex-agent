import { describe, expect, it } from 'vitest';
import { createFakeSupabase } from '../../tenancy/__tests__/fake-postgrest';
import { createOrgScopedClient } from '../../tenancy/scoped-client';
import { mergeClients } from '../merge';

const ORG = 'org-acme';
const USER = '11111111-1111-4111-8111-111111111111';
const KEEP = 'aaaa0000-0000-4000-8000-000000000001';
const GONE = 'aaaa0000-0000-4000-8000-000000000002';

const client = (id: string, name: string, key: string) => ({
  id,
  organization_id: ORG,
  name,
  legal_name: null,
  tax_id: null,
  name_key: key,
  status: 'active',
  services: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

describe('mergeClients moves sales and CRM rows', () => {
  it('re-points quotes, opportunities, activities and surveys to the kept client', async () => {
    const fake = createFakeSupabase({
      users: [{ id: USER, organization_id: ORG, email: 'a@acme.com', name: 'Ana' }],
      clients: [client(KEEP, 'Coltrans', 'coltrans'), client(GONE, 'Coltrans Ltda', 'coltransltda')],
      sales_documents: [
        { id: 's1', organization_id: ORG, client_id: GONE, kind: 'quote', number: 1 },
        { id: 's2', organization_id: ORG, client_id: KEEP, kind: 'quote', number: 2 },
      ],
      crm_opportunities: [{ id: 'o1', organization_id: ORG, client_id: GONE }],
      crm_activities: [{ id: 'a1', organization_id: ORG, client_id: GONE }],
      nps_surveys: [{ id: 'n1', organization_id: ORG, client_id: GONE }],
      nps_responses: [{ id: 'r1', organization_id: ORG, client_id: GONE }],
    });
    const db = createOrgScopedClient(fake.client, ORG);
    const out = await mergeClients(db, { keepId: KEEP, mergeId: GONE, userId: USER });

    expect(out.moved.sales_documents).toBe(1);
    expect(out.moved.crm_opportunities).toBe(1);
    expect(out.moved.crm_activities).toBe(1);
    expect(out.moved.nps_surveys).toBe(1);
    expect(out.moved.nps_responses).toBe(1);
    const t = fake.tables;
    expect((t.sales_documents ?? []).every((r) => r.client_id === KEEP)).toBe(true);
    expect((t.crm_opportunities ?? [])[0]?.client_id).toBe(KEEP);
    expect((t.clients ?? []).map((c) => c.id)).toEqual([KEEP]);
  });
});
