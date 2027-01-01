import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import type { Express } from 'express';

process.env.NODE_ENV = 'test';

let mongo: MongoMemoryServer;
// The app is imported only after the environment points at the in-memory
// server, since configuration is read at module load.
let app: Express;

interface Session {
  accessToken: string;
  slug: string;
}

interface SentEmail {
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
}

/** Runs `work` and returns the emails the log provider wrote meanwhile. */
async function captureEmails<T>(work: () => Promise<T>): Promise<{ result: T; emails: SentEmail[] }> {
  const { logger } = await import('../src/logger.js');
  const spy = vi.spyOn(logger, 'info');
  try {
    const result = await work();
    const emails = spy.mock.calls
      .map(([payload]) => payload as Partial<SentEmail> | undefined)
      .filter((payload): payload is SentEmail => typeof payload?.subject === 'string');
    return { result, emails };
  } finally {
    spy.mockRestore();
  }
}

const linkToken = (text: string, path: string) =>
  decodeURIComponent(new RegExp(`/${path}\\?token=([^\\s]+)`).exec(text)![1]!);
const codeIn = (text: string) => /code[^\d]*(\d{6})/.exec(text)![1]!;

async function platform() {
  const { getBaseConnection } = await import('../src/db/connection.js');
  const { platformModels } = await import('../src/models/platform.js');
  return platformModels(getBaseConnection());
}

/** Starts a signup and returns the verification email it sent. */
async function startSignup(slug: string, name: string, email = `owner@${slug}.example.org`): Promise<SentEmail> {
  const { emails } = await captureEmails(() =>
    request(app)
      .post('/api/v1/auth/signup')
      .send({ organizationName: name, slug, name: `${name} Director`, email, password: 'SuperSecret123' })
      .expect(202),
  );
  const sent = emails.find((e) => e.to === email);
  expect(sent).toBeDefined();
  return sent!;
}

/** Full signup: request, then confirm with the emailed link. */
async function signup(slug: string, name: string): Promise<Session> {
  const sent = await startSignup(slug, name);
  const response = await request(app)
    .post('/api/v1/auth/verify-email')
    .send({ token: linkToken(sent.text, 'verify-email') })
    .expect(201);
  return { accessToken: response.body.accessToken, slug };
}

async function signIn(slug: string): Promise<Session> {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: `owner@${slug}.example.org`, password: 'SuperSecret123', tenantSlug: slug })
    .expect(200);
  return { accessToken: response.body.accessToken, slug };
}

const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongo.getUri();
  process.env.PLATFORM_DB_NAME = 'test_platform';
  process.env.TENANT_DB_PREFIX = 'test_tenant_';
  process.env.JWT_ACCESS_SECRET = 'test-access-secret-value-1234567890';
  process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-value-1234567890';
  process.env.STORAGE_PROVIDER = 'local';
  // Every scenario signs up from the same address; keep the limiter out of the way.
  process.env.AUTH_RATE_LIMIT = '10000';
  process.env.AUTH_EMAIL_MIN_RESPONSE_MS = '0';
  process.env.PLATFORM_ADMIN_EMAILS = ' Owner@bootstrap-admin.example.org , , owner@bootstrap-refresh.example.org ';
  process.env.LOCAL_STORAGE_DIR = mkdtempSync(path.join(tmpdir(), 'score-assign-uploads-'));

  const { connect } = await import('../src/db/connection.js');
  const { ensurePlatformCatalog } = await import('../src/services/provisioning.js');
  await connect(mongo.getUri());
  await ensurePlatformCatalog();
  app = (await import('../src/app.js')).createApp();
}, 180_000);

afterAll(async () => {
  const { disconnect } = await import('../src/db/connection.js');
  await disconnect();
  await mongo.stop();
});

describe('signup and provisioning', () => {
  it('provisions a workspace seeded with instruments, a season and a draft form', async () => {
    const session = await signup('choir-a', 'Choir A');

    const instruments = await request(app)
      .get('/api/v1/instruments')
      .set(auth(session))
      .expect(200);
    expect(instruments.body.map((i: { name: string }) => i.name)).toEqual([
      'Piccolo',
      'E-flat Flute',
      'C Flute',
      'Alto Flute',
      'Bass Flute',
      'Contrabass Flute',
    ]);

    const seasons = await request(app).get('/api/v1/seasons').set(auth(session)).expect(200);
    expect(seasons.body).toHaveLength(1);

    const forms = await request(app).get('/api/v1/forms').set(auth(session)).expect(200);
    expect(forms.body[0].status).toBe('draft');
    // The seeded form is the ranked-preference flute choir template.
    expect(forms.body[0].fieldCount).toBeGreaterThan(5);
  });

  it('starts the tenant on a 7 day trial', async () => {
    const session = await signup('choir-trial', 'Choir Trial');
    const plans = await request(app).get('/api/v1/billing/plans').set(auth(session)).expect(200);
    expect(plans.body.current.status).toBe('trialing');
    const days = (new Date(plans.body.current.trialEndsAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.5);
    expect(days).toBeLessThan(7.5);
  });

  it('rejects a duplicate workspace slug', async () => {
    await signup('choir-dupe', 'Choir Dupe');
    await request(app)
      .post('/api/v1/auth/signup')
      .send({
        organizationName: 'Another',
        slug: 'choir-dupe',
        name: 'Someone',
        email: 'other@example.org',
        password: 'SuperSecret123',
      })
      .expect(409);
  });

  it('rejects a reserved workspace slug', async () => {
    await request(app)
      .post('/api/v1/auth/signup')
      .send({
        organizationName: 'Admin Co',
        slug: 'admin',
        name: 'Someone',
        email: 'admin-co@example.org',
        password: 'SuperSecret123',
      })
      .expect(409);
  });
  it('adds new default instruments to existing workspaces in catalog order', async () => {
    const session = await signup('choir-legacy', 'Choir Legacy');
    const { getBaseConnection } = await import('../src/db/connection.js');
    const { platformModels } = await import('../src/models/platform.js');
    const { getTenantModels } = await import('../src/db/tenantRegistry.js');
    const { upgradeExistingTenants } = await import('../src/services/provisioning.js');
    const tenant = await platformModels(getBaseConnection()).Tenant.findOne({ slug: 'choir-legacy' }).lean();
    const db = getTenantModels(tenant!.dbName);

    // Recreate a workspace provisioned before E-flat Flute existed, with a custom instrument.
    await db.Instrument.deleteOne({ key: 'e_flat_flute' });
    await db.Instrument.updateMany({ order: { $gt: 2 } }, { $inc: { order: -1 } });
    await db.Instrument.create({ key: 'harp', name: 'Harp', order: 6, active: true });

    await upgradeExistingTenants();
    await upgradeExistingTenants();

    const instruments = await request(app).get('/api/v1/instruments').set(auth(session)).expect(200);
    expect(instruments.body.map((i: { name: string }) => i.name)).toEqual([
      'Piccolo',
      'E-flat Flute',
      'C Flute',
      'Alto Flute',
      'Bass Flute',
      'Contrabass Flute',
      'Harp',
    ]);
  });
});

describe('tenant isolation', () => {
  it('does not leak one tenant\u2019s musicians to another', async () => {
    const a = await signup('iso-a', 'Iso A');
    const b = await signup('iso-b', 'Iso B');

    const instruments = await request(app).get('/api/v1/instruments').set(auth(a)).expect(200);
    await request(app)
      .post('/api/v1/musicians')
      .set(auth(a))
      .send({
        name: 'Only In A',
        email: 'only-in-a@example.org',
        instruments: [{ instrumentId: instruments.body[1].id, rank: 1 }],
      })
      .expect(201);

    const fromA = await request(app).get('/api/v1/musicians').set(auth(a)).expect(200);
    const fromB = await request(app).get('/api/v1/musicians').set(auth(b)).expect(200);

    expect(fromA.body).toHaveLength(1);
    expect(fromB.body).toHaveLength(0);
  });

  it('refuses requests without a token', async () => {
    await request(app).get('/api/v1/musicians').expect(401);
  });
});

describe('public intake', () => {
  it('stores the raw submission and derives a musician record', async () => {
    const session = await signup('intake-co', 'Intake Co');
    const forms = await request(app).get('/api/v1/forms').set(auth(session)).expect(200);
    const form = await request(app)
      .get(`/api/v1/forms/${forms.body[0].id}`)
      .set(auth(session))
      .expect(200);

    // Open the form so the public endpoint will serve it.
    await request(app)
      .put(`/api/v1/forms/${forms.body[0].id}`)
      .set(auth(session))
      .send({ ...form.body, status: 'open' })
      .expect(200);

    const publicForm = await request(app)
      .get('/api/v1/public/forms/registration')
      .set('x-tenant-slug', 'intake-co')
      .expect(200);
    const flute = publicForm.body.instruments.find((i: { name: string }) => i.name === 'C Flute');
    const piccolo = publicForm.body.instruments.find((i: { name: string }) => i.name === 'Piccolo');

    await request(app)
      .post('/api/v1/public/forms/registration/responses')
      .set('x-tenant-slug', 'intake-co')
      .send({
        answers: {
          name: 'Ranked Player',
          email: 'ranked@example.org',
          phone: '602-555-0111',
          member_status: 'yes',
          rehearsal_attendance: 'yes',
          // Drag order: piccolo first, C flute second.
          instruments: [piccolo.id, flute.id],
          doubling: 'yes',
          experience: 'advanced',
          difficulty: 'challenging',
          printed_part: 'no',
        },
      })
      .expect(201);

    const musicians = await request(app).get('/api/v1/musicians').set(auth(session)).expect(200);
    expect(musicians.body).toHaveLength(1);
    expect(musicians.body[0].instruments).toEqual([
      { instrumentId: piccolo.id, rank: 1 },
      { instrumentId: flute.id, rank: 2 },
    ]);
    expect(musicians.body[0].willingToDouble).toBe(true);
    expect(musicians.body[0].experienceLevel).toBe('advanced');

    const responses = await request(app)
      .get(`/api/v1/forms/${forms.body[0].id}/responses`)
      .set(auth(session))
      .expect(200);
    // The verbatim answers are kept alongside the derived projection.
    expect(responses.body[0].answers.member_status).toBe('yes');
  });

  it('applies a repeat registration only after the musician confirms by email', async () => {
    const publicForm = await request(app)
      .get('/api/v1/public/forms/registration')
      .set('x-tenant-slug', 'intake-co')
      .expect(200);
    const flute = publicForm.body.instruments.find((i: { name: string }) => i.name === 'C Flute');
    const resubmit = (name: string) =>
      request(app)
        .post('/api/v1/public/forms/registration/responses')
        .set('x-tenant-slug', 'intake-co')
        .send({
          answers: {
            name,
            email: 'ranked@example.org',
            phone: '602-555-0123',
            member_status: 'yes',
            rehearsal_attendance: 'yes',
            instruments: [flute.id],
            doubling: 'yes',
            experience: 'advanced',
            difficulty: 'challenging',
            printed_part: 'no',
          },
        });

    const fresh = await request(app)
      .post('/api/v1/public/forms/registration/responses')
      .set('x-tenant-slug', 'intake-co')
      .send({
        answers: {
          name: 'Someone New',
          email: 'new@example.org',
          phone: '602-555-0123',
          member_status: 'yes',
          rehearsal_attendance: 'yes',
          instruments: [flute.id],
          doubling: 'yes',
          experience: 'advanced',
          difficulty: 'challenging',
          printed_part: 'no',
        },
      })
      .expect(201);
    const impostor = await resubmit('Impostor').expect(201);
    // The same reply either way, so the form cannot reveal who is registered.
    expect(impostor.body).toEqual(fresh.body);

    const session = await signIn('intake-co');
    const named = async () =>
      (await request(app).get('/api/v1/musicians').set(auth(session)).expect(200)).body.find(
        (m: { email: string }) => m.email === 'ranked@example.org',
      );
    expect((await named()).name).toBe('Ranked Player');
    expect((await named()).instruments).toHaveLength(2);

    const { getBaseConnection } = await import('../src/db/connection.js');
    const { platformModels } = await import('../src/models/platform.js');
    const { getTenantModels } = await import('../src/db/tenantRegistry.js');
    const { createOpaqueToken } = await import('../src/services/tokens.js');
    const tenant = await platformModels(getBaseConnection()).Tenant.findOne({ slug: 'intake-co' });
    const db = getTenantModels(tenant!.dbName);
    const pending = await db.IntakeResponse.findOne({ status: 'pending' });
    expect(pending?.confirmTokenHash).toBeTruthy();
    const { token, hash } = createOpaqueToken();
    pending!.confirmTokenHash = hash;
    await pending!.save();

    await request(app)
      .post('/api/v1/public/registration/confirm')
      .set('x-tenant-slug', 'intake-co')
      .send({ token: 'not-the-right-token' })
      .expect(401);
    await request(app)
      .post('/api/v1/public/registration/confirm')
      .set('x-tenant-slug', 'intake-co')
      .send({ token })
      .expect(200);
    expect((await named()).name).toBe('Impostor');
    expect((await named()).instruments).toEqual([{ instrumentId: flute.id, rank: 1 }]);

    // Each link works once.
    await request(app)
      .post('/api/v1/public/registration/confirm')
      .set('x-tenant-slug', 'intake-co')
      .send({ token })
      .expect(401);
  });

  it('rejects a submission missing a required answer', async () => {
    await request(app)
      .post('/api/v1/public/forms/registration/responses')
      .set('x-tenant-slug', 'intake-co')
      .send({ answers: { name: 'No Email' } })
      .expect(400);
  });

  it('refuses a closed form', async () => {
    const session = await signup('closed-co', 'Closed Co');
    void session;
    await request(app)
      .get('/api/v1/public/forms/registration')
      .set('x-tenant-slug', 'closed-co')
      .expect(403);
  });

  it('omits disabled fields from public forms, skips them in validation/roles, and tolerates stale answers', async () => {
    const session = await signIn('intake-co');
    const forms = await request(app).get('/api/v1/forms').set(auth(session)).expect(200);
    const form = (await request(app).get(`/api/v1/forms/${forms.body[0].id}`).set(auth(session)).expect(200)).body;

    // Disabling a required engine role without an enabled replacement is rejected.
    await request(app)
      .put(`/api/v1/forms/${form.id}`)
      .set(auth(session))
      .send({
        ...form,
        fields: form.fields.map((f: { role?: string | null }) =>
          f.role === 'name' ? { ...f, enabled: false } : f,
        ),
      })
      .expect(400);

    // Two fields with the same role are allowed when one is disabled, but not when both are enabled.
    const extraPhone = {
      key: 'mobile_phone',
      label: 'Mobile Phone',
      helpText: null,
      type: 'phone',
      role: 'phone',
      required: false,
      enabled: true,
      options: [],
      order: form.fields.length,
    };
    await request(app)
      .put(`/api/v1/forms/${form.id}`)
      .set(auth(session))
      .send({ ...form, fields: [...form.fields, extraPhone] })
      .expect(400);

    const fieldsWithDisabled = form.fields.map((f: { key: string }) =>
      f.key === 'phone' || f.key === 'member_status' ? { ...f, enabled: false } : f,
    );
    await request(app)
      .put(`/api/v1/forms/${form.id}`)
      .set(auth(session))
      .send({ ...form, fields: [...fieldsWithDisabled, extraPhone] })
      .expect(200);

    // Disable both phone fields and member_status to test omission, validation skip, and stale answers.
    await request(app)
      .put(`/api/v1/forms/${form.id}`)
      .set(auth(session))
      .send({ ...form, fields: fieldsWithDisabled })
      .expect(200);

    const publicForm = await request(app)
      .get('/api/v1/public/forms/registration')
      .set('x-tenant-slug', 'intake-co')
      .expect(200);
    const publicKeys = publicForm.body.form.fields.map((f: { key: string }) => f.key);
    expect(publicKeys).not.toContain('phone');
    expect(publicKeys).not.toContain('member_status');
    expect(publicKeys).toContain('name');

    const flute = publicForm.body.instruments.find((i: { name: string }) => i.name === 'C Flute');
    // Stale answer for disabled radio field (invalid option) and disabled phone role should not fail or populate normalized.phone.
    await request(app)
      .post('/api/v1/public/forms/registration/responses')
      .set('x-tenant-slug', 'intake-co')
      .send({
        answers: {
          name: 'Stale Submitter',
          email: 'stale@example.org',
          phone: '602-555-9999',
          member_status: 'unexpected_stale_value',
          rehearsal_attendance: 'yes',
          instruments: [flute.id],
          experience: 'advanced',
          difficulty: 'moderate',
          printed_part: 'no',
        },
      })
      .expect(201);

    const musicians = await request(app).get('/api/v1/musicians').set(auth(session)).expect(200);
    const stale = musicians.body.find((m: { email: string }) => m.email === 'stale@example.org');
    expect(stale).toBeDefined();
    expect(stale.phone).toBeNull();

    // Returning musician confirming an update on a form with disabled phone keeps their saved phone.
    const { emails } = await captureEmails(() =>
      request(app)
        .post('/api/v1/public/forms/registration/responses')
        .set('x-tenant-slug', 'intake-co')
        .send({
          answers: {
            name: 'Ranked Player',
            email: 'ranked@example.org',
            rehearsal_attendance: 'yes',
            instruments: [flute.id],
            experience: 'advanced',
            difficulty: 'moderate',
            printed_part: 'no',
          },
        })
        .expect(201),
    );
    const confirmEmail = emails.find((e) => e.to === 'ranked@example.org');
    expect(confirmEmail).toBeDefined();
    const token = linkToken(confirmEmail!.text, 'confirm-registration');
    await request(app)
      .post('/api/v1/public/registration/confirm')
      .set('x-tenant-slug', 'intake-co')
      .send({ token })
      .expect(200);

    const updatedMusicians = await request(app).get('/api/v1/musicians').set(auth(session)).expect(200);
    const ranked = updatedMusicians.body.find((m: { email: string }) => m.email === 'ranked@example.org');
    expect(ranked.phone).toBe('602-555-0123');
  });
});

describe('groups', () => {
  it('limits each song to musicians in its groups and cleans up on delete', async () => {
    const session = await signup('group-co', 'Group Co');
    const api = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string) =>
      request(app)[method](`/api/v1${url}`).set(auth(session));
    const instruments = await api('get', '/instruments').expect(200);
    const flute = instruments.body.find((i: { name: string }) => i.name === 'C Flute').id;

    const monday = (await api('post', '/groups').send({ name: 'Monday' }).expect(201)).body.id;
    const wednesday = (await api('post', '/groups').send({ name: 'Wednesday' }).expect(201)).body.id;
    const chamber = (await api('post', '/groups').send({ name: 'Chamber' }).expect(201)).body.id;
    expect((await api('get', '/groups').expect(200)).body.map((g: { name: string }) => g.name)).toEqual([
      'Chamber',
      'Monday',
      'Wednesday',
    ]);

    const program = await api('post', '/seasons')
      .send({ name: 'Christmas 2026', concertDate: '2026-12-23', groupIds: [monday, wednesday] })
      .expect(201);
    const seasonId = program.body.id;

    // A song may only pick groups that perform in its program.
    await api('post', `/seasons/${seasonId}/songs`).send({ title: 'Bad', groupIds: [chamber] }).expect(400);
    const mondayOnly = await api('post', `/seasons/${seasonId}/songs`)
      .send({ title: 'Monday Piece', groupIds: [monday] })
      .expect(201);
    const combined = await api('post', `/seasons/${seasonId}/songs`).send({ title: 'Combined' }).expect(201);
    for (const songId of [mondayOnly.body.id, combined.body.id]) {
      await api('post', `/seasons/${seasonId}/parts/bulk`)
        .send({ songId, instrumentId: flute, count: 1, minPlayers: 1, maxPlayers: 2 })
        .expect(201);
    }

    const ids: Record<string, string> = {};
    for (const [name, groupIds] of [
      ['Mona', [monday]],
      ['Wes', [wednesday]],
      ['Both', [monday, wednesday]],
    ] as const) {
      const created = await api('post', '/musicians')
        .send({
          name,
          email: `${name.toLowerCase()}@group-co.example.org`,
          instruments: [{ instrumentId: flute, rank: 1 }],
          groupIds,
        })
        .expect(201);
      ids[name] = created.body.id;
    }

    await api('post', `/seasons/${seasonId}/runs`).send({ fillToMaxPlayers: true }).expect(201);
    const board = await api('get', `/seasons/${seasonId}/board`).expect(200);
    const playersOn = (songId: string) =>
      board.body.parts
        .filter((p: { songId: string }) => p.songId === songId)
        .flatMap((p: { assignments: { musicianId: string }[] }) => p.assignments.map((a) => a.musicianId));
    for (const id of playersOn(mondayOnly.body.id)) expect([ids.Mona, ids.Both]).toContain(id);
    expect(playersOn(mondayOnly.body.id)).not.toContain(ids.Wes);

    const partOnMonday = board.body.parts.find((p: { songId: string }) => p.songId === mondayOnly.body.id).id;
    const move = await api('post', `/seasons/${seasonId}/assignments`)
      .send({ partId: partOnMonday, musicianId: ids.Wes })
      .expect(201);
    expect(move.body.warnings.map((w: { code: string }) => w.code)).toContain('outside_groups');

    // Removing Monday from the program also removes it from its songs.
    await api('patch', `/seasons/${seasonId}`).send({ groupIds: [wednesday] }).expect(200);
    const songs = await api('get', `/seasons/${seasonId}/songs`).expect(200);
    expect(songs.body.find((s: { id: string }) => s.id === mondayOnly.body.id).groupIds).toEqual([]);

    await api('put', `/musicians/${ids.Mona}/groups`).send({ groupIds: [monday, chamber] }).expect(200);
    await api('delete', `/groups/${monday}`).expect(204);
    const musicians = await api('get', '/musicians').expect(200);
    expect(musicians.body.find((m: { id: string }) => m.id === ids.Mona).groupIds).toEqual([chamber]);
    expect(musicians.body.find((m: { id: string }) => m.id === ids.Both).groupIds).toEqual([wednesday]);
    // A deleted group's id is dropped rather than failing the whole save.
    const stale = await api('put', `/musicians/${ids.Mona}/groups`).send({ groupIds: [monday, chamber] }).expect(200);
    expect(stale.body.groupIds).toEqual([chamber]);
  });

  it('balances workload per group and shows musicians their own groups first', async () => {
    const session = await signup('pergroup-co', 'Per Group Co');
    const api = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string) =>
      request(app)[method](`/api/v1${url}`).set(auth(session));
    const instruments = await api('get', '/instruments').expect(200);
    const flute = instruments.body.find((i: { name: string }) => i.name === 'C Flute').id;
    const monday = (await api('post', '/groups').send({ name: 'Monday' }).expect(201)).body.id;
    const wednesday = (await api('post', '/groups').send({ name: 'Wednesday' }).expect(201)).body.id;
    const seasonId = (
      await api('post', '/seasons').send({ name: 'Spring', groupIds: [monday, wednesday] }).expect(201)
    ).body.id;
    const songIds: Record<string, string> = {};
    for (const [title, groupIds] of [
      ['Monday Piece', [monday]],
      ['Wednesday Piece', [wednesday]],
    ] as const) {
      songIds[title] = (
        await api('post', `/seasons/${seasonId}/songs`).send({ title, groupIds }).expect(201)
      ).body.id;
      await api('post', `/seasons/${seasonId}/parts/bulk`)
        .send({ songId: songIds[title], instrumentId: flute, count: 2, minPlayers: 1, maxPlayers: 1 })
        .expect(201);
    }
    const ids: Record<string, string> = {};
    for (const [name, groupIds] of [
      ['Both', [monday, wednesday]],
      ['Mona', [monday]],
      ['Wes', [wednesday]],
    ] as const) {
      ids[name] = (
        await api('post', '/musicians')
          .send({
            name,
            email: `${name.toLowerCase()}@pergroup-co.example.org`,
            instruments: [{ instrumentId: flute, rank: 1 }],
            groupIds,
          })
          .expect(201)
      ).body.id;
    }

    await api('post', `/seasons/${seasonId}/runs`).send({}).expect(201);
    const board = await api('get', `/seasons/${seasonId}/board`).expect(200);
    const held = (musicianId: string, songId: string) =>
      board.body.parts
        .filter((p: { songId: string }) => p.songId === songId)
        .flatMap((p: { assignments: { musicianId: string }[] }) => p.assignments)
        .filter((a: { musicianId: string }) => a.musicianId === musicianId).length;
    // Two parts per group and two members per group: one each, so "Both" plays twice.
    expect(held(ids.Both!, songIds['Monday Piece']!)).toBe(1);
    expect(held(ids.Both!, songIds['Wednesday Piece']!)).toBe(1);
    expect(held(ids.Mona!, songIds['Monday Piece']!)).toBe(1);
    expect(held(ids.Wes!, songIds['Wednesday Piece']!)).toBe(1);

    const { getBaseConnection } = await import('../src/db/connection.js');
    const { platformModels } = await import('../src/models/platform.js');
    const { getTenantModels } = await import('../src/db/tenantRegistry.js');
    const { createOpaqueToken } = await import('../src/services/tokens.js');
    const tenant = await platformModels(getBaseConnection()).Tenant.findOne({ slug: 'pergroup-co' });
    const db = getTenantModels(tenant!.dbName);
    const { token, hash } = createOpaqueToken();
    await db.MusicianLoginToken.create({
      musicianId: ids.Mona,
      tokenHash: hash,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const verified = await request(app)
      .post('/api/v1/musician-auth/verify')
      .set('x-tenant-slug', 'pergroup-co')
      .send({ token })
      .expect(200);
    const myParts = await request(app)
      .get('/api/v1/musician/my-parts')
      .set('Authorization', `Bearer ${verified.body.accessToken}`)
      .expect(200);
    expect(myParts.body.musician.groupIds).toEqual([monday]);
    expect(myParts.body.groups).toEqual([{ id: monday, name: 'Monday' }]);
    expect(myParts.body.assignments.map((a: { groupIds: string[] }) => a.groupIds)).toEqual([[monday]]);
  });

  it('records groups from an intake form question', async () => {
    const session = await signup('group-intake', 'Group Intake');
    const monday = (
      await request(app).post('/api/v1/groups').set(auth(session)).send({ name: 'Monday' }).expect(201)
    ).body.id;
    const forms = await request(app).get('/api/v1/forms').set(auth(session)).expect(200);
    const form = (await request(app).get(`/api/v1/forms/${forms.body[0].id}`).set(auth(session)).expect(200)).body;
    await request(app)
      .put(`/api/v1/forms/${form.id}`)
      .set(auth(session))
      .send({
        title: form.title,
        slug: form.slug,
        description: form.description,
        status: 'open',
        confirmationMessage: form.confirmationMessage,
        fields: [
          ...form.fields,
          { key: 'groups', label: 'Groups', type: 'checkbox', role: 'groups', required: false, options: [], order: form.fields.length },
        ],
      })
      .expect(200);

    const publicForm = await request(app)
      .get(`/api/v1/public/forms/${form.slug}`)
      .set('x-tenant-slug', 'group-intake')
      .expect(200);
    expect(publicForm.body.groups).toEqual([{ id: monday, name: 'Monday' }]);
    const answers: Record<string, unknown> = { groups: [monday, 'not-a-group'] };
    for (const field of publicForm.body.form.fields) {
      if (field.key === 'groups' || !field.required) continue;
      if (field.type === 'instrument_ranking') answers[field.key] = [publicForm.body.instruments[0].id];
      else if (field.type === 'email') answers[field.key] = 'joiner@example.org';
      else if (field.type === 'radio') answers[field.key] = field.options[0].value;
      else if (field.type === 'checkbox') answers[field.key] = [field.options[0].value];
      else if (field.type === 'boolean') answers[field.key] = true;
      else answers[field.key] = field.type === 'phone' ? '555-123-4567' : 'Joiner';
    }
    await request(app)
      .post(`/api/v1/public/forms/${form.slug}/responses`)
      .set('x-tenant-slug', 'group-intake')
      .send({ answers })
      .expect(201);
    const musicians = await request(app).get('/api/v1/musicians').set(auth(session)).expect(200);
    expect(musicians.body[0].groupIds).toEqual([monday]);
  });
});

describe('song part distribution', () => {
  it('edits a part and reorders a song without moving other songs', async () => {
    const session = await signup('order-co', 'Order Co');
    const instruments = await request(app).get('/api/v1/instruments').set(auth(session)).expect(200);
    const flute = instruments.body.find((i: { name: string }) => i.name === 'C Flute').id;
    const alto = instruments.body.find((i: { name: string }) => i.name === 'Alto Flute').id;
    const seasons = await request(app).get('/api/v1/seasons').set(auth(session)).expect(200);
    const seasonId = seasons.body[0].id;

    const songIds: string[] = [];
    for (const title of ['First Piece', 'Second Piece']) {
      const song = await request(app)
        .post(`/api/v1/seasons/${seasonId}/songs`)
        .set(auth(session))
        .send({ title })
        .expect(201);
      songIds.push(song.body.id);
      await request(app)
        .post(`/api/v1/seasons/${seasonId}/parts/bulk`)
        .set(auth(session))
        .send({ songId: song.body.id, instrumentId: flute, count: 3 })
        .expect(201);
    }

    const listParts = async () =>
      (await request(app).get(`/api/v1/seasons/${seasonId}/parts`).set(auth(session)).expect(200))
        .body as { id: string; songId: string; partNumber: number; instrumentName: string; minPlayers: number; maxPlayers: number }[];
    const before = await listParts();
    const second = before.filter((p) => p.songId === songIds[1]);

    await request(app)
      .patch(`/api/v1/parts/${second[0]!.id}`)
      .set(auth(session))
      .send({ instrumentId: alto, minPlayers: 2, maxPlayers: 4, difficulty: 'challenging' })
      .expect(200);
    await request(app)
      .patch(`/api/v1/parts/${second[0]!.id}`)
      .set(auth(session))
      .send({ maxPlayers: 1 })
      .expect(400);

    // Changing the instrument resets players' confirmations and moves the
    // assignment to the new instrument.
    const musician = await request(app)
      .post('/api/v1/musicians')
      .set(auth(session))
      .send({
        name: 'Alto Player',
        email: 'alto@order-co.example.org',
        instruments: [{ instrumentId: flute, rank: 1 }, { instrumentId: alto, rank: 2 }],
      })
      .expect(201);
    const target = second[1]!.id;
    const placed = await request(app)
      .post(`/api/v1/seasons/${seasonId}/assignments`)
      .set(auth(session))
      .send({ partId: target, musicianId: musician.body.id })
      .expect(201);
    const { getBaseConnection } = await import('../src/db/connection.js');
    const { platformModels } = await import('../src/models/platform.js');
    const { getTenantModels } = await import('../src/db/tenantRegistry.js');
    const tenant = await platformModels(getBaseConnection()).Tenant.findOne({ slug: 'order-co' });
    const db = getTenantModels(tenant!.dbName);
    await db.Assignment.updateOne({ _id: placed.body.id }, { $set: { 'confirmation.status': 'accepted' } });
    await request(app).patch(`/api/v1/parts/${target}`).set(auth(session)).send({ instrumentId: alto }).expect(200);
    const moved = await db.Assignment.findById(placed.body.id).lean();
    expect(String(moved!.instrumentId)).toBe(alto);
    expect(moved!.confirmation.status).toBe('pending');

    const reversed = [...second].reverse().map((p) => p.id);
    await request(app)
      .put(`/api/v1/songs/${songIds[1]}/part-order`)
      .set(auth(session))
      .send({ partIds: reversed })
      .expect(204);
    await request(app)
      .put(`/api/v1/songs/${songIds[1]}/part-order`)
      .set(auth(session))
      .send({ partIds: reversed.slice(1) })
      .expect(400);

    const after = await listParts();
    expect(after.map((p) => p.id)).toEqual([...before.slice(0, 3).map((p) => p.id), ...reversed]);

    // Interleaved, duplicate order values (e.g. after deletes and re-adds)
    // must not let one song's reorder move another song's parts.
    const first = before.filter((p) => p.songId === songIds[0]);
    await request(app)
      .post(`/api/v1/seasons/${seasonId}/parts/bulk`)
      .set(auth(session))
      .send({ songId: songIds[0], instrumentId: alto, count: 1 })
      .expect(201);
    const withExtra = await listParts();
    const firstIds = withExtra.filter((p) => p.songId === songIds[0]).map((p) => p.id);
    await request(app)
      .put(`/api/v1/songs/${songIds[0]}/part-order`)
      .set(auth(session))
      .send({ partIds: [...firstIds].reverse() })
      .expect(204);
    const final = await listParts();
    expect(final.filter((p) => p.songId === songIds[1]).map((p) => p.id)).toEqual(reversed);
    expect(final.filter((p) => p.songId === songIds[0]).map((p) => p.id)).toEqual([...firstIds].reverse());
    expect(first.length).toBe(3);
    expect(after[5]).toMatchObject({ instrumentName: 'Alto Flute', minPlayers: 2, maxPlayers: 4 });
  });
});

describe('assignment run and manual moves', () => {
  it('assigns parts on demand, then supports a drag-and-drop move', async () => {
    const session = await signup('run-co', 'Run Co');
    const instruments = await request(app).get('/api/v1/instruments').set(auth(session)).expect(200);
    const flute = instruments.body.find((i: { name: string }) => i.name === 'C Flute').id;
    const seasons = await request(app).get('/api/v1/seasons').set(auth(session)).expect(200);
    const seasonId = seasons.body[0].id;

    const song = await request(app)
      .post(`/api/v1/seasons/${seasonId}/songs`)
      .set(auth(session))
      .send({ title: 'Test Piece' })
      .expect(201);

    await request(app)
      .post(`/api/v1/seasons/${seasonId}/parts/bulk`)
      .set(auth(session))
      .send({ songId: song.body.id, instrumentId: flute, count: 3 })
      .expect(201);

    for (const name of ['Player One', 'Player Two', 'Player Three']) {
      await request(app)
        .post('/api/v1/musicians')
        .set(auth(session))
        .send({
          name,
          email: `${name.toLowerCase().replace(/\s+/g, '.')}@example.org`,
          instruments: [{ instrumentId: flute, rank: 1 }],
        })
        .expect(201);
    }

    const run = await request(app)
      .post(`/api/v1/seasons/${seasonId}/runs`)
      .set(auth(session))
      .send({})
      .expect(201);
    expect(run.body.stats.partsUnfilled).toBe(0);
    expect(run.body.stats.assignmentsCreated).toBe(3);

    const board = await request(app)
      .get(`/api/v1/seasons/${seasonId}/board`)
      .set(auth(session))
      .expect(200);
    expect(board.body.parts).toHaveLength(3);
    expect(board.body.unassigned).toHaveLength(0);

    // Move the musician on part 1 over to part 2, as a drag would.
    const source = board.body.parts[0];
    const targetPart = board.body.parts[1];
    const moved = await request(app)
      .patch(`/api/v1/assignments/${source.assignments[0].id}`)
      .set(auth(session))
      .send({ partId: targetPart.id, musicianId: source.assignments[0].musicianId })
      .expect(200);
    // Part 2 already holds someone, so the director is warned about capacity.
    expect(moved.body.warnings.map((w: { code: string }) => w.code)).toContain('over_capacity');

    const after = await request(app)
      .get(`/api/v1/seasons/${seasonId}/board`)
      .set(auth(session))
      .expect(200);
    const target = after.body.parts.find((p: { id: string }) => p.id === targetPart.id);
    expect(target.assignments).toHaveLength(2);
  });

  it('keeps locked assignments across a re-run and can revert a run', async () => {
    const session = await signup('lock-co', 'Lock Co');
    const instruments = await request(app).get('/api/v1/instruments').set(auth(session)).expect(200);
    const flute = instruments.body.find((i: { name: string }) => i.name === 'C Flute').id;
    const seasons = await request(app).get('/api/v1/seasons').set(auth(session)).expect(200);
    const seasonId = seasons.body[0].id;
    const song = await request(app)
      .post(`/api/v1/seasons/${seasonId}/songs`)
      .set(auth(session))
      .send({ title: 'Lockable' })
      .expect(201);
    await request(app)
      .post(`/api/v1/seasons/${seasonId}/parts/bulk`)
      .set(auth(session))
      .send({ songId: song.body.id, instrumentId: flute, count: 2 })
      .expect(201);
    for (const name of ['Lock A', 'Lock B']) {
      await request(app)
        .post('/api/v1/musicians')
        .set(auth(session))
        .send({
          name,
          email: `${name.toLowerCase().replace(/\s+/g, '.')}@example.org`,
          instruments: [{ instrumentId: flute, rank: 1 }],
        })
        .expect(201);
    }

    await request(app)
      .post(`/api/v1/seasons/${seasonId}/runs`)
      .set(auth(session))
      .send({})
      .expect(201);

    const board = await request(app)
      .get(`/api/v1/seasons/${seasonId}/board`)
      .set(auth(session))
      .expect(200);
    const pinned = board.body.parts[0].assignments[0];
    await request(app)
      .post(`/api/v1/assignments/${pinned.id}/lock`)
      .set(auth(session))
      .send({ locked: true })
      .expect(200);

    const rerun = await request(app)
      .post(`/api/v1/seasons/${seasonId}/runs`)
      .set(auth(session))
      .send({})
      .expect(201);

    const afterRerun = await request(app)
      .get(`/api/v1/seasons/${seasonId}/board`)
      .set(auth(session))
      .expect(200);
    const stillThere = afterRerun.body.parts
      .find((p: { id: string }) => p.id === board.body.parts[0].id)
      .assignments.some((a: { musicianId: string }) => a.musicianId === pinned.musicianId);
    expect(stillThere).toBe(true);

    const reverted = await request(app)
      .post(`/api/v1/runs/${rerun.body.runId}/revert`)
      .set(auth(session))
      .expect(200);
    expect(reverted.body.restored).toBe(2);
  });
});

describe('plan limits', () => {
  it('blocks the 4th part and 11th musician once the trial has lapsed', async () => {
    const session = await signup('limit-co', 'Limit Co');
    const { getBaseConnection } = await import('../src/db/connection.js');
    const { platformModels } = await import('../src/models/platform.js');
    const { Tenant } = platformModels(getBaseConnection());
    // Expire the trial so free-tier caps take effect.
    await Tenant.updateOne({ slug: 'limit-co' }, { $set: { trialEndsAt: new Date(Date.now() - 1000) } });

    const instruments = await request(app).get('/api/v1/instruments').set(auth(session)).expect(200);
    const flute = instruments.body.find((i: { name: string }) => i.name === 'C Flute').id;
    const seasons = await request(app).get('/api/v1/seasons').set(auth(session)).expect(200);
    const seasonId = seasons.body[0].id;
    const song = await request(app)
      .post(`/api/v1/seasons/${seasonId}/songs`)
      .set(auth(session))
      .send({ title: 'Free Tier Piece' })
      .expect(201);

    await request(app)
      .post(`/api/v1/seasons/${seasonId}/parts/bulk`)
      .set(auth(session))
      .send({ songId: song.body.id, instrumentId: flute, count: 3 })
      .expect(201);

    const overParts = await request(app)
      .post(`/api/v1/seasons/${seasonId}/parts`)
      .set(auth(session))
      .send({ songId: song.body.id, instrumentId: flute, partNumber: 4 })
      .expect(402);
    expect(overParts.body.error.code).toBe('plan_limit_reached');

    for (let i = 0; i < 10; i += 1) {
      await request(app)
        .post('/api/v1/musicians')
        .set(auth(session))
        .send({
          name: `Free Player ${i}`,
          email: `free.player.${i}@example.org`,
          instruments: [{ instrumentId: flute, rank: 1 }],
        })
        .expect(201);
    }
    await request(app)
      .post('/api/v1/musicians')
      .set(auth(session))
      .send({
        name: 'One Too Many',
        email: 'one.too.many@example.org',
        instruments: [{ instrumentId: flute, rank: 1 }],
      })
      .expect(402);
  });
});

describe('billing', () => {
  it('quotes each discount category against the $96 annual plan', async () => {
    const session = await signup('discount-co', 'Discount Co');
    for (const [code, total] of [
      ['STUDENT30', 6720],
      ['TEACHER40', 5760],
      ['NONPROFIT50', 4800],
    ] as const) {
      const quote = await request(app)
        .post('/api/v1/billing/quote')
        .set(auth(session))
        .send({ discountCode: code })
        .expect(200);
      expect(quote.body.totalCents).toBe(total);
      expect(quote.body.requiresVerification).toBe(true);
    }
  });

  it('rejects an unknown code', async () => {
    const session = await signup('badcode-co', 'Bad Code Co');
    await request(app)
      .post('/api/v1/billing/quote')
      .set(auth(session))
      .send({ discountCode: 'NOPE' })
      .expect(400);
  });

  it('activates the annual plan and lifts the free limits', async () => {
    const session = await signup('upgrade-co', 'Upgrade Co');
    const checkout = await request(app)
      .post('/api/v1/billing/checkout')
      .set(auth(session))
      .send({ planKey: 'annual', discountCode: 'NONPROFIT50' })
      .expect(201);
    expect(checkout.body.quote.totalCents).toBe(4800);
    expect(checkout.body.activated).toBe(true);

    const usage = await request(app).get('/api/v1/usage').set(auth(session)).expect(200);
    expect(usage.body.plan).toBe('annual');
    expect(usage.body.limits.maxParts).toBeGreaterThan(3);
  });

  it('lists a $12 monthly plan next to the $96 annual plan', async () => {
    const session = await signup('plans-co', 'Plans Co');
    const plans = await request(app).get('/api/v1/billing/plans').set(auth(session)).expect(200);
    const byKey = Object.fromEntries(
      plans.body.plans.map((p: { key: string; priceCents: number; interval: string }) => [p.key, p]),
    );
    expect(byKey.monthly).toMatchObject({ priceCents: 1200, interval: 'month' });
    expect(byKey.annual).toMatchObject({ priceCents: 9600, interval: 'year' });
  });

  it('quotes and activates the monthly plan with a discount and a one month period', async () => {
    const session = await signup('monthly-co', 'Monthly Co');
    const quote = await request(app)
      .post('/api/v1/billing/quote')
      .set(auth(session))
      .send({ planKey: 'monthly', discountCode: 'TEACHER40' })
      .expect(200);
    expect(quote.body).toMatchObject({ planKey: 'monthly', listPriceCents: 1200, totalCents: 720 });

    const checkout = await request(app)
      .post('/api/v1/billing/checkout')
      .set(auth(session))
      .send({ planKey: 'monthly' })
      .expect(201);
    expect(checkout.body.quote.totalCents).toBe(1200);

    const plans = await request(app).get('/api/v1/billing/plans').set(auth(session)).expect(200);
    expect(plans.body.current).toMatchObject({ plan: 'monthly', status: 'active' });
    const days = (new Date(plans.body.current.currentPeriodEnd).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(27);
    expect(days).toBeLessThan(32);
    expect(plans.body.current.limits.maxParts).toBeGreaterThan(3);
  });

  it('refuses a second redemption of a one-per-tenant code', async () => {
    const session = await signup('once-co', 'Once Co');
    await request(app)
      .post('/api/v1/billing/checkout')
      .set(auth(session))
      .send({ planKey: 'annual', discountCode: 'STUDENT30' })
      .expect(201);
    await request(app)
      .post('/api/v1/billing/checkout')
      .set(auth(session))
      .send({ planKey: 'annual', discountCode: 'STUDENT30' })
      .expect(400);
  });
});

describe('musician portal', () => {
  it('signs a musician in by emailed link and records a confirmation', async () => {
    const session = await signup('portal-co', 'Portal Co');
    const instruments = await request(app).get('/api/v1/instruments').set(auth(session)).expect(200);
    const flute = instruments.body.find((i: { name: string }) => i.name === 'C Flute').id;
    const seasons = await request(app).get('/api/v1/seasons').set(auth(session)).expect(200);
    const seasonId = seasons.body[0].id;
    const song = await request(app)
      .post(`/api/v1/seasons/${seasonId}/songs`)
      .set(auth(session))
      .send({ title: 'Portal Piece' })
      .expect(201);
    await request(app)
      .post(`/api/v1/seasons/${seasonId}/parts/bulk`)
      .set(auth(session))
      .send({ songId: song.body.id, instrumentId: flute, count: 1 })
      .expect(201);
    await request(app)
      .post('/api/v1/musicians')
      .set(auth(session))
      .send({
        name: 'Portal Player',
        email: 'portal.player@example.org',
        instruments: [{ instrumentId: flute, rank: 1 }],
      })
      .expect(201);
    await request(app)
      .post(`/api/v1/seasons/${seasonId}/runs`)
      .set(auth(session))
      .send({})
      .expect(201);

    // The link is emailed, so read the issued token straight from the tenant db.
    const { getBaseConnection } = await import('../src/db/connection.js');
    const { platformModels } = await import('../src/models/platform.js');
    const { getTenantModels } = await import('../src/db/tenantRegistry.js');
    const { createOpaqueToken } = await import('../src/services/tokens.js');
    const tenant = await platformModels(getBaseConnection()).Tenant.findOne({ slug: 'portal-co' });
    const db = getTenantModels(tenant!.dbName);
    const musician = await db.Musician.findOne({ email: 'portal.player@example.org' });
    const { token, hash } = createOpaqueToken();
    await db.MusicianLoginToken.create({
      musicianId: musician!._id,
      tokenHash: hash,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const verified = await request(app)
      .post('/api/v1/musician-auth/verify')
      .set('x-tenant-slug', 'portal-co')
      .send({ token })
      .expect(200);

    const myParts = await request(app)
      .get('/api/v1/musician/my-parts')
      .set('Authorization', `Bearer ${verified.body.accessToken}`)
      .expect(200);
    expect(myParts.body.assignments).toHaveLength(1);
    expect(myParts.body.assignments[0].confirmation).toBe('pending');

    const confirmed = await request(app)
      .post('/api/v1/musician/confirm')
      .set('Authorization', `Bearer ${verified.body.accessToken}`)
      .send({ assignmentId: myParts.body.assignments[0].id, accepted: true })
      .expect(200);
    expect(confirmed.body.confirmation).toBe('accepted');
  });

  it('reports success for an unknown email so addresses cannot be probed', async () => {
    await request(app)
      .post('/api/v1/musician-auth/request-link')
      .set('x-tenant-slug', 'portal-co')
      .send({ email: 'nobody@example.org' })
      .expect(202);
  });
});

describe('song library', () => {
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

  async function setup(slug: string) {
    const session = await signup(slug, `${slug} Co`);
    const api = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string) =>
      request(app)[method](`/api/v1${url}`).set(auth(session));
    const instruments = (await api('get', '/instruments').expect(200)).body as { id: string; name: string }[];
    const flute = instruments.find((i) => i.name === 'C Flute')!.id;
    const alto = instruments.find((i) => i.name === 'Alto Flute')!.id;
    const library = await api('post', '/library/songs')
      .send({
        title: 'Sleigh Ride',
        composer: 'Anderson',
        parts: [
          { instrumentId: flute, partNumber: 1, difficulty: 'challenging' },
          { instrumentId: flute, partNumber: 2 },
          { instrumentId: alto, partNumber: 1, minPlayers: 1, maxPlayers: 2 },
        ],
      })
      .expect(201);
    const seasonId = (await api('post', '/seasons').send({ name: 'Winter', concertDate: '2026-12-20' }).expect(201))
      .body.id;
    return { session, api, flute, alto, librarySongId: library.body.id as string, seasonId: seasonId as string };
  }

  it('copies library parts into a program song that can change on its own', async () => {
    const { api, flute, librarySongId, seasonId } = await setup('library-copy');
    const added = await api('post', `/seasons/${seasonId}/songs`).send({ librarySongId }).expect(201);
    expect(added.body).toMatchObject({ title: 'Sleigh Ride', librarySongId, partsCopied: 3 });

    const board = await api('get', `/seasons/${seasonId}/board`).expect(200);
    const parts = board.body.parts.filter((p: { songId: string }) => p.songId === added.body.id);
    expect(parts).toHaveLength(3);
    const flute1 = parts.find((p: { instrumentId: string; partNumber: number }) => p.instrumentId === flute && p.partNumber === 1);
    expect(flute1.difficulty).toBe('challenging');

    // Tweaking the program copy leaves the library untouched.
    await api('patch', `/parts/${flute1.id}`).send({ difficulty: 'easier' }).expect(200);
    const library = await api('get', `/library/songs/${librarySongId}`).expect(200);
    expect(library.body.parts[0].difficulty).toBe('challenging');
    expect(library.body.usedBy).toBe(1);

    // A second program gets a fresh copy of the library parts.
    const other = (await api('post', '/seasons').send({ name: 'Spring', concertDate: '2027-04-01' }).expect(201)).body.id;
    await api('post', `/seasons/${other}/songs`).send({ librarySongId }).expect(201);
    const otherBoard = await api('get', `/seasons/${other}/board`).expect(200);
    expect(otherBoard.body.parts.map((p: { difficulty: string }) => p.difficulty)).toContain('challenging');

    await api('post', `/seasons/${seasonId}/songs`).send({ librarySongId: '000000000000000000000000' }).expect(404);
    // Songs created by hand still get a library entry to hold their PDFs.
    const manual = await api('post', `/seasons/${seasonId}/songs`).send({ title: 'Hand Made' }).expect(201);
    expect(manual.body.librarySongId).toBeTruthy();
  });

  it('removes a song from a program with its assignments and keeps the library song and PDFs', async () => {
    const { api, flute, librarySongId, seasonId } = await setup('library-remove');
    await api('post', `/library/songs/${librarySongId}/files?instrumentId=${flute}&partNumber=1`)
      .attach('file', PDF, { filename: 'flute1.pdf', contentType: 'application/pdf' })
      .expect(201);
    const song = (await api('post', `/seasons/${seasonId}/songs`).send({ librarySongId }).expect(201)).body.id;
    const keep = (await api('post', `/seasons/${seasonId}/songs`).send({ title: 'Keep Me' }).expect(201)).body.id;
    await api('post', `/seasons/${seasonId}/parts/bulk`).send({ songId: keep, instrumentId: flute, count: 1 }).expect(201);
    const musician = await api('post', '/musicians')
      .send({ name: 'Remy', email: 'remy@library-remove.example.org', instruments: [{ instrumentId: flute, rank: 1 }] })
      .expect(201);
    const board = await api('get', `/seasons/${seasonId}/board`).expect(200);
    for (const part of board.body.parts.filter((p: { instrumentId: string }) => p.instrumentId === flute)) {
      await api('post', `/seasons/${seasonId}/assignments`).send({ partId: part.id, musicianId: musician.body.id }).expect(201);
    }
    const held = (b: { body: { parts: { assignments: unknown[] }[] } }) =>
      b.body.parts.flatMap((p) => p.assignments).length;
    const before = await api('get', `/seasons/${seasonId}/board`).expect(200);
    expect(held(before)).toBe(3);
    // The musician stays in the roster with a count of the parts they hold.
    expect(before.body.roster).toEqual([expect.objectContaining({ id: musician.body.id, assignedCount: 3 })]);

    const removed = await api('delete', `/seasons/${seasonId}/songs/${song}`).expect(200);
    expect(removed.body).toMatchObject({ partsDeleted: 3, assignmentsDeleted: 2 });

    const after = await api('get', `/seasons/${seasonId}/board`).expect(200);
    expect(after.body.songs.map((s: { id: string }) => s.id)).toEqual([keep]);
    expect(after.body.parts).toHaveLength(1);
    expect(held(after)).toBe(1);
    expect(after.body.roster[0].assignedCount).toBe(1);

    const library = await api('get', `/library/songs/${librarySongId}`).expect(200);
    expect(library.body.parts).toHaveLength(3);
    expect((await api('get', `/library/songs/${librarySongId}/files`).expect(200)).body).toHaveLength(1);
    await api('delete', `/seasons/${seasonId}/songs/${song}`).expect(404);
  });

  it('validates PDF uploads and their part tags', async () => {
    const { session, api, flute, alto, librarySongId, seasonId } = await setup('library-pdf');
    const upload = (query: string, body: Buffer, contentType = 'application/pdf', filename = 'part.pdf') =>
      api('post', `/library/songs/${librarySongId}/files?${query}`).attach('file', body, { filename, contentType });

    // Tags must name an existing instrument and a part the song really has.
    await upload(`partNumber=1`, PDF).expect(400);
    await upload(`instrumentId=${flute}`, PDF).expect(400);
    await upload(`instrumentId=${flute}&partNumber=0`, PDF).expect(400);
    await upload(`instrumentId=000000000000000000000000&partNumber=1`, PDF).expect(400);
    await upload(`instrumentId=not-an-id&partNumber=1`, PDF).expect(400);
    await upload(`instrumentId=${alto}&partNumber=2`, PDF).expect(400);
    // Only real PDFs: declared type and %PDF signature.
    await upload(`instrumentId=${flute}&partNumber=1`, PDF, 'text/plain', 'part.txt').expect(400);
    await upload(`instrumentId=${flute}&partNumber=1`, Buffer.from('MZ not a pdf'), 'application/pdf').expect(400);
    await api('post', `/library/songs/${librarySongId}/files?instrumentId=${flute}&partNumber=1`)
      .send({ not: 'multipart' })
      .expect(400);

    // A part may have several files.
    const first = await upload(`instrumentId=${flute}&partNumber=1`, PDF, 'application/pdf', 'flute1-a.pdf').expect(201);
    await upload(`instrumentId=${flute}&partNumber=1`, PDF, 'application/pdf', 'flute1-b.pdf').expect(201);
    expect(first.body).toMatchObject({ instrumentId: flute, partNumber: 1, partLabel: '1st', size: PDF.length });

    // A part added only to a program copy can be tagged too.
    const song = (await api('post', `/seasons/${seasonId}/songs`).send({ librarySongId }).expect(201)).body.id;
    await api('post', `/seasons/${seasonId}/parts`).send({ songId: song, instrumentId: alto, partNumber: 2 }).expect(201);
    await upload(`instrumentId=${alto}&partNumber=2`, PDF).expect(201);

    const files = await api('get', `/library/songs/${librarySongId}/files`).expect(200);
    expect(files.body).toHaveLength(3);
    const download = await api('get', `/library/songs/${librarySongId}/files/${first.body.id}/download`)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(Buffer.compare(download.body as Buffer, PDF)).toBe(0);

    await api('delete', `/library/songs/${librarySongId}/files/${first.body.id}`).expect(204);
    expect((await api('get', `/library/songs/${librarySongId}/files`).expect(200)).body).toHaveLength(2);
    // The library song cannot go while a program still uses it.
    await api('delete', `/library/songs/${librarySongId}`).expect(409);

    // Part PDFs are not accessible to viewers.
    const remaining = (await api('get', `/library/songs/${librarySongId}/files`).expect(200)).body as { id: string }[];
    const { signAccessToken, verifyAccessToken } = await import('../src/services/tokens.js');
    const { tenantId, tenantSlug } = verifyAccessToken(session.accessToken);
    const { PlatformUser } = await platform();
    const viewerUser = await PlatformUser.create({
      email: 'viewer@library-pdf.example.org',
      name: 'Val Viewer',
      passwordHash: 'not-used',
      memberships: [{ tenantId, role: 'viewer' }],
      emailVerifiedAt: new Date(),
    });
    const viewerToken = signAccessToken({
      sub: String(viewerUser._id),
      email: viewerUser.email,
      tenantId,
      tenantSlug,
      isPlatformAdmin: false,
      role: 'viewer',
    });
    const viewer = { accessToken: viewerToken, slug: 'library-pdf' };
    await request(app).get(`/api/v1/library/songs/${librarySongId}/files`).set(auth(viewer)).expect(403);
    await request(app)
      .get(`/api/v1/library/songs/${librarySongId}/files/${remaining[0]!.id}/download`)
      .set(auth(viewer))
      .expect(403);
  });

  it('attaches the PDFs for each musician\'s parts when emailing parts', async () => {
    const { api, flute, librarySongId, seasonId } = await setup('library-email');
    await api('post', `/library/songs/${librarySongId}/files?instrumentId=${flute}&partNumber=2`)
      .attach('file', PDF, { filename: 'flute2.pdf', contentType: 'application/pdf' })
      .expect(201);
    await api('post', `/library/songs/${librarySongId}/files?instrumentId=${flute}&partNumber=1`)
      .attach('file', PDF, { filename: 'flute1.pdf', contentType: 'application/pdf' })
      .expect(201);
    await api('post', `/seasons/${seasonId}/songs`).send({ librarySongId }).expect(201);
    const musician = await api('post', '/musicians')
      .send({ name: 'Ella', email: 'ella@library-email.example.org', instruments: [{ instrumentId: flute, rank: 1 }] })
      .expect(201);
    const board = await api('get', `/seasons/${seasonId}/board`).expect(200);
    const flute2 = board.body.parts.find((p: { instrumentId: string; partNumber: number }) => p.instrumentId === flute && p.partNumber === 2);
    await api('post', `/seasons/${seasonId}/assignments`).send({ partId: flute2.id, musicianId: musician.body.id }).expect(201);

    const { logger } = await import('../src/logger.js');
    const spy = vi.spyOn(logger, 'info');
    try {
      await api('post', `/seasons/${seasonId}/notify`).send({}).expect(200);
      const email = spy.mock.calls
        .map(([payload]) => payload as { to?: string; attachments?: { filename: string; bytes: number }[] })
        .find((payload) => payload?.to === 'ella@library-email.example.org');
      expect(email?.attachments).toEqual([{ filename: 'flute2.pdf', bytes: PDF.length }]);
    } finally {
      spy.mockRestore();
    }
  });

  it('links to the musician portal instead of attaching PDFs over the size limit', async () => {
    const { api, flute, librarySongId, seasonId } = await setup('library-big');
    const uploaded = await api('post', `/library/songs/${librarySongId}/files?instrumentId=${flute}&partNumber=2`)
      .attach('file', PDF, { filename: 'flute2.pdf', contentType: 'application/pdf' })
      .expect(201);
    await api('post', `/library/songs/${librarySongId}/files?instrumentId=${flute}&partNumber=1`)
      .attach('file', PDF, { filename: 'flute1.pdf', contentType: 'application/pdf' })
      .expect(201);
    await api('post', `/seasons/${seasonId}/songs`).send({ librarySongId }).expect(201);
    const musician = await api('post', '/musicians')
      .send({ name: 'Ben', email: 'ben@library-big.example.org', instruments: [{ instrumentId: flute, rank: 1 }] })
      .expect(201);
    const board = await api('get', `/seasons/${seasonId}/board`).expect(200);
    const flute2 = board.body.parts.find((p: { instrumentId: string; partNumber: number }) => p.instrumentId === flute && p.partNumber === 2);
    await api('post', `/seasons/${seasonId}/assignments`).send({ partId: flute2.id, musicianId: musician.body.id }).expect(201);

    const { config } = await import('../src/config.js');
    const { logger } = await import('../src/logger.js');
    const saved = config.EMAIL_MAX_ATTACHMENT_BYTES;
    config.EMAIL_MAX_ATTACHMENT_BYTES = PDF.length - 1;
    const spy = vi.spyOn(logger, 'info');
    try {
      await api('post', `/seasons/${seasonId}/notify`).send({}).expect(200);
      const email = spy.mock.calls
        .map(([payload]) => payload as { to?: string; text?: string; attachments?: unknown[] })
        .find((payload) => payload?.to === 'ben@library-big.example.org');
      expect(email?.attachments).toEqual([]);
      expect(email?.text).toContain('too large to attach');
      expect(email?.text).toContain('https://library-big.scoreassign.com/musician');
    } finally {
      spy.mockRestore();
      config.EMAIL_MAX_ATTACHMENT_BYTES = saved;
    }

    // The portal lists and serves only the PDFs for parts the musician holds.
    const { getBaseConnection } = await import('../src/db/connection.js');
    const { platformModels } = await import('../src/models/platform.js');
    const { getTenantModels } = await import('../src/db/tenantRegistry.js');
    const { createOpaqueToken } = await import('../src/services/tokens.js');
    const tenant = await platformModels(getBaseConnection()).Tenant.findOne({ slug: 'library-big' });
    const db = getTenantModels(tenant!.dbName);
    const { token, hash } = createOpaqueToken();
    await db.MusicianLoginToken.create({
      musicianId: musician.body.id,
      tokenHash: hash,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const verified = await request(app)
      .post('/api/v1/musician-auth/verify')
      .set('x-tenant-slug', 'library-big')
      .send({ token })
      .expect(200);
    const bearer = { Authorization: `Bearer ${verified.body.accessToken}` };
    const myParts = await request(app).get('/api/v1/musician/my-parts').set(bearer).expect(200);
    expect(myParts.body.assignments[0].files).toEqual([{ id: uploaded.body.id, filename: 'flute2.pdf' }]);
    const download = await request(app)
      .get(`/api/v1/musician/files/${uploaded.body.id}/download`)
      .set(bearer)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(Buffer.compare(download.body as Buffer, PDF)).toBe(0);
    const others = (await api('get', `/library/songs/${librarySongId}/files`).expect(200)).body as { id: string; filename: string }[];
    const flute1 = others.find((f) => f.filename === 'flute1.pdf')!;
    await request(app).get(`/api/v1/musician/files/${flute1.id}/download`).set(bearer).expect(404);
  });
});

describe('per-group instrument preferences', () => {
  it('copies rankings to each group, keeps them apart, and migrates old records', async () => {
    const session = await signup('group-prefs', 'Group Prefs');
    const api = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string) =>
      request(app)[method](`/api/v1${url}`).set(auth(session));
    const instruments = (await api('get', '/instruments').expect(200)).body as { id: string; name: string }[];
    const flute = instruments.find((i) => i.name === 'C Flute')!.id;
    const picc = instruments.find((i) => i.name === 'Piccolo')!.id;
    const band = (await api('post', '/groups').send({ name: 'Band' }).expect(201)).body.id;
    const choir = (await api('post', '/groups').send({ name: 'Choir' }).expect(201)).body.id;

    const created = await api('post', '/musicians')
      .send({
        name: 'Gil',
        email: 'gil@group-prefs.example.org',
        instruments: [{ instrumentId: flute, rank: 1 }],
        groupIds: [band],
      })
      .expect(201);
    // Joining a group seeds its ranking from the musician's existing one.
    await api('put', `/musicians/${created.body.id}/groups`).send({ groupIds: [band, choir] }).expect(200);
    await api('put', `/musicians/${created.body.id}`)
      .send({
        name: 'Gil',
        email: 'gil@group-prefs.example.org',
        groupIds: [band, choir],
        groupPreferences: [
          { groupId: band, instruments: [{ instrumentId: flute, rank: 1 }] },
          { groupId: choir, instruments: [{ instrumentId: picc, rank: 1 }, { instrumentId: flute, rank: 2 }] },
        ],
      })
      .expect(200);
    const musicians = (await api('get', '/musicians').expect(200)).body;
    const gil = musicians.find((m: { name: string }) => m.name === 'Gil');
    expect(gil.groupPreferences).toEqual([
      { groupId: band, instruments: [{ instrumentId: flute, rank: 1 }] },
      { groupId: choir, instruments: [{ instrumentId: picc, rank: 1 }, { instrumentId: flute, rank: 2 }] },
    ]);
    expect(gil.assignedCount).toBe(0);

    // Migration: global rankings are copied into every group a musician belongs to.
    const old = await api('post', '/musicians')
      .send({ name: 'Old', email: 'old@group-prefs.example.org', instruments: [{ instrumentId: flute, rank: 1 }], groupIds: [band, choir] })
      .expect(201);
    const { getTenantModels } = await import('../src/db/tenantRegistry.js');
    const { getBaseConnection } = await import('../src/db/connection.js');
    const { platformModels } = await import('../src/models/platform.js');
    const { migrateTenantData } = await import('../src/services/preferences.js');
    const tenant = await platformModels(getBaseConnection()).Tenant.findOne({ slug: 'group-prefs' }).lean();
    const db = getTenantModels(tenant!.dbName);
    // Simulate a record written before per-group rankings existed.
    await db.Musician.updateOne({ _id: old.body.id }, { $unset: { groupPreferences: 1 } });
    await migrateTenantData(db);
    const migrated = await db.Musician.findById(old.body.id).lean();
    expect(migrated!.groupPreferences.map((g) => String(g.groupId))).toEqual([band, choir]);
    expect(migrated!.groupPreferences.every((g) => g.instruments[0]!.instrumentId === flute)).toBe(true);
  });
});

describe('email verification', () => {
  it('holds a signup as pending: no session, tenant or user until verified', async () => {
    const sent = await startSignup('verify-co', 'Verify Co');
    const pending = await request(app)
      .post('/api/v1/auth/signup')
      .send({
        organizationName: 'Verify Co',
        slug: 'verify-co',
        name: 'Verify Co Director',
        email: 'owner@verify-co.example.org',
        password: 'SuperSecret123',
      })
      .expect(202);
    expect(pending.body).toMatchObject({ status: 'pending_verification', email: 'owner@verify-co.example.org' });
    expect(pending.body.accessToken).toBeUndefined();
    expect(pending.headers['set-cookie']).toBeUndefined();

    const { Tenant, PlatformUser, PendingSignup } = await platform();
    expect(await Tenant.exists({ slug: 'verify-co' })).toBeNull();
    expect(await PlatformUser.exists({ email: 'owner@verify-co.example.org' })).toBeNull();
    expect(await PendingSignup.countDocuments({ email: 'owner@verify-co.example.org' })).toBe(1);
    expect(sent.text).toContain('https://scoreassign.com/verify-email?token=');
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'owner@verify-co.example.org', password: 'SuperSecret123' })
      .expect(401);
  });

  it('verifies by code, provisions the workspace, signs in and sends the welcome email', async () => {
    const sent = await startSignup('code-co', 'Code Co');
    const email = 'owner@code-co.example.org';
    await request(app).post('/api/v1/auth/verify-email').send({ email, code: '00000x' }).expect(400);

    const { result, emails } = await captureEmails(() =>
      request(app).post('/api/v1/auth/verify-email').send({ email, code: codeIn(sent.text) }).expect(201),
    );
    expect(result.body.tenant.slug).toBe('code-co');
    expect(result.body.user).toMatchObject({ email, role: 'owner', name: 'Code Co Director' });
    expect(result.headers['set-cookie']?.[0]).toContain('sa_refresh=');
    await request(app)
      .get('/api/v1/instruments')
      .set({ Authorization: `Bearer ${result.body.accessToken}` })
      .expect(200);

    const welcome = emails.find((e) => e.to === email);
    expect(welcome?.subject).toContain('Welcome');
    expect(welcome?.text).toContain('Code Co');
    expect(welcome?.text).toContain('https://code-co.scoreassign.com');

    const { PendingSignup, PlatformUser } = await platform();
    expect(await PendingSignup.countDocuments({ email })).toBe(0);
    expect((await PlatformUser.findOne({ email }).lean())?.emailVerifiedAt).toBeInstanceOf(Date);
    // The link is single-use: the pending record is gone.
    await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: linkToken(sent.text, 'verify-email') })
      .expect(400);
  });

  it('rejects bad and expired tokens and locks the code after repeated misses', async () => {
    await request(app).post('/api/v1/auth/verify-email').send({ token: 'not-a-real-token-at-all' }).expect(400);

    const sent = await startSignup('expired-co', 'Expired Co');
    const { PendingSignup, Tenant } = await platform();
    await PendingSignup.updateOne(
      { email: 'owner@expired-co.example.org' },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: linkToken(sent.text, 'verify-email') })
      .expect(400);
    expect(await Tenant.exists({ slug: 'expired-co' })).toBeNull();

    const locked = await startSignup('locked-co', 'Locked Co');
    const email = 'owner@locked-co.example.org';
    const wrong = codeIn(locked.text) === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i += 1) {
      await request(app).post('/api/v1/auth/verify-email').send({ email, code: wrong }).expect(400);
    }
    await request(app).post('/api/v1/auth/verify-email').send({ email, code: codeIn(locked.text) }).expect(400);
  });

  it('resends a fresh link and code, retiring the old ones', async () => {
    const first = await startSignup('resend-co', 'Resend Co');
    const email = 'owner@resend-co.example.org';
    const { emails } = await captureEmails(() =>
      request(app).post('/api/v1/auth/resend-verification').send({ email }).expect(204),
    );
    const second = emails.find((e) => e.to === email)!;
    expect(linkToken(second.text, 'verify-email')).not.toBe(linkToken(first.text, 'verify-email'));
    await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: linkToken(first.text, 'verify-email') })
      .expect(400);
    await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: linkToken(second.text, 'verify-email') })
      .expect(201);

    // Unknown addresses get the same answer and no email.
    const unknown = await captureEmails(() =>
      request(app).post('/api/v1/auth/resend-verification').send({ email: 'nobody@resend.example.org' }).expect(204),
    );
    expect(unknown.emails).toHaveLength(0);
  });

  it('returns 409 when the slug was claimed before verification', async () => {
    const late = await startSignup('race-co', 'Race Co', 'late@race-co.example.org');
    await signup('race-co', 'Race Co');
    await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: linkToken(late.text, 'verify-email') })
      .expect(409);
    const { PendingSignup } = await platform();
    expect(await PendingSignup.countDocuments({ email: 'late@race-co.example.org' })).toBe(0);
  });

  it('sends the welcome email when an invited user accepts', async () => {
    const owner = await signup('invite-co', 'Invite Co');
    const invited = await captureEmails(() =>
      request(app)
        .post('/api/v1/team/invites')
        .set(auth(owner))
        .send({ email: 'player@invite-co.example.org', role: 'director' })
        .expect(201),
    );
    const token = linkToken(invited.emails.find((e) => e.to === 'player@invite-co.example.org')!.text, 'accept-invite');
    const { emails } = await captureEmails(() =>
      request(app)
        .post('/api/v1/auth/accept-invite')
        .send({ token, name: 'Pat Player', password: 'SuperSecret123' })
        .expect(201),
    );
    const welcome = emails.find((e) => e.to === 'player@invite-co.example.org');
    expect(welcome?.subject).toBe('Welcome to Invite Co on ScoreAssign');
    expect(welcome?.text).toContain('https://invite-co.scoreassign.com');
  });

  it('previews invites and requires existing password when an existing user accepts an invite', async () => {
    const ownerA = await signup('invite-preview-a', 'Workspace A');
    const ownerB = await signup('invite-preview-b', 'Workspace B');

    // Invite a brand-new email to Workspace A
    const inviteNew = await captureEmails(() =>
      request(app)
        .post('/api/v1/tenant-admin/invites')
        .set(auth(ownerA))
        .send({ email: 'returning@example.org', role: 'assistant' })
        .expect(201),
    );
    const tokenA = linkToken(inviteNew.emails.find((e) => e.to === 'returning@example.org')!.text, 'accept-invite');

    const previewNew = await request(app)
      .post('/api/v1/auth/invite-preview')
      .send({ token: tokenA })
      .expect(200);
    expect(previewNew.body).toEqual({
      email: 'returning@example.org',
      tenantName: 'Workspace A',
      role: 'assistant',
      existingAccount: false,
    });

    await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: tokenA, name: 'Returning User', password: 'ExistingPassword123' })
      .expect(201);

    // Invite the now-existing email to Workspace B
    const inviteExisting = await captureEmails(() =>
      request(app)
        .post('/api/v1/tenant-admin/invites')
        .set(auth(ownerB))
        .send({ email: 'returning@example.org', role: 'librarian' })
        .expect(201),
    );
    const tokenB = linkToken(inviteExisting.emails.find((e) => e.to === 'returning@example.org')!.text, 'accept-invite');

    const previewExisting = await request(app)
      .post('/api/v1/auth/invite-preview')
      .send({ token: tokenB })
      .expect(200);
    expect(previewExisting.body).toEqual({
      email: 'returning@example.org',
      tenantName: 'Workspace B',
      role: 'librarian',
      existingAccount: true,
    });

    // Wrong password must be rejected with 401 and must NOT consume the invite
    await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: tokenB, password: 'WrongPassword123' })
      .expect(401);

    // Correct existing password succeeds without needing name
    const accepted = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: tokenB, password: 'ExistingPassword123' })
      .expect(201);
    expect(accepted.body.user.email).toBe('returning@example.org');
    expect(accepted.body.user.role).toBe('librarian');
    expect(accepted.body.tenant.slug).toBe('invite-preview-b');
  });
});

describe('password reset', () => {
  it('answers forgot-password and resend no sooner than the fixed minimum, registered or not', async () => {
    const { config } = await import('../src/config.js');
    await signup('timing-co', 'Timing Co');
    const saved = config.AUTH_EMAIL_MIN_RESPONSE_MS;
    config.AUTH_EMAIL_MIN_RESPONSE_MS = 300;
    try {
      for (const [url, email] of [
        ['/api/v1/auth/forgot-password', 'ghost@example.org'],
        ['/api/v1/auth/forgot-password', 'owner@timing-co.example.org'],
        ['/api/v1/auth/resend-verification', 'ghost@example.org'],
      ] as const) {
        const started = Date.now();
        await request(app).post(url).send({ email }).expect(204);
        expect(Date.now() - started).toBeGreaterThanOrEqual(295);
      }
    } finally {
      config.AUTH_EMAIL_MIN_RESPONSE_MS = saved;
    }
  });

  it('is enumeration-safe and resets the password, revoking every session', async () => {
    const unknown = await captureEmails(() =>
      request(app).post('/api/v1/auth/forgot-password').send({ email: 'ghost@example.org' }).expect(204),
    );
    expect(unknown.emails).toHaveLength(0);

    await signup('reset-co', 'Reset Co');
    const email = 'owner@reset-co.example.org';
    const agent = request.agent(app);
    await agent.post('/api/v1/auth/login').send({ email, password: 'SuperSecret123' }).expect(200);
    await agent.post('/api/v1/auth/refresh').set('x-tenant-slug', 'reset-co').expect(200);

    const { emails } = await captureEmails(() =>
      request(app).post('/api/v1/auth/forgot-password').send({ email }).expect(204),
    );
    const sent = emails.find((e) => e.to === email)!;
    expect(sent.text).toContain('https://scoreassign.com/reset-password?token=');
    const token = linkToken(sent.text, 'reset-password');

    await request(app).post('/api/v1/auth/reset-password').send({ token, password: 'short' }).expect(400);
    await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'BrandNewSecret456' })
      .expect(204);

    // Old sessions and the old password are gone; the token is single-use.
    await agent.post('/api/v1/auth/refresh').set('x-tenant-slug', 'reset-co').expect(401);
    await request(app).post('/api/v1/auth/login').send({ email, password: 'SuperSecret123' }).expect(401);
    await request(app).post('/api/v1/auth/login').send({ email, password: 'BrandNewSecret456' }).expect(200);
    await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'AnotherSecret789' })
      .expect(400);
  });

  it('rejects an expired reset token', async () => {
    await signup('reset-exp', 'Reset Exp');
    const email = 'owner@reset-exp.example.org';
    const { emails } = await captureEmails(() =>
      request(app).post('/api/v1/auth/forgot-password').send({ email }).expect(204),
    );
    const token = linkToken(emails.find((e) => e.to === email)!.text, 'reset-password');
    const { PasswordResetToken } = await platform();
    await PasswordResetToken.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'BrandNewSecret456' })
      .expect(400);
  });
});

describe('email provider', () => {
  it('posts to SendGrid when configured and falls back to logging without a key', async () => {
    const { config } = await import('../src/config.js');
    const { emailProvider } = await import('../src/services/email.js');
    const saved = { provider: config.EMAIL_PROVIDER, key: config.SENDGRID_API_KEY };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 202 }));
    try {
      config.EMAIL_PROVIDER = 'sendgrid';
      config.SENDGRID_API_KEY = 'SG.test-key';
      const provider = emailProvider();
      expect(provider.name).toBe('sendgrid');
      await provider.send({
        to: 'someone@example.org',
        subject: 'Hello',
        text: 'Body',
        attachments: [{ filename: 'a.pdf', contentType: 'application/pdf', content: Buffer.from('pdf') }],
      });
      const [url, init] = fetchSpy.mock.calls[0]!;
      expect(url).toBe('https://api.sendgrid.com/v3/mail/send');
      expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer SG.test-key');
      expect(JSON.parse(init!.body as string)).toMatchObject({
        personalizations: [{ to: [{ email: 'someone@example.org' }] }],
        subject: 'Hello',
        content: [{ type: 'text/plain', value: 'Body' }],
        attachments: [{ filename: 'a.pdf', content: Buffer.from('pdf').toString('base64') }],
      });

      fetchSpy.mockResolvedValueOnce(new Response('bad', { status: 400 }));
      await expect(provider.send({ to: 'x@example.org', subject: 's', text: 't' })).rejects.toThrow('400');

      config.SENDGRID_API_KEY = '';
      expect(emailProvider().name).toBe('log');
    } finally {
      config.EMAIL_PROVIDER = saved.provider;
      config.SENDGRID_API_KEY = saved.key;
      fetchSpy.mockRestore();
    }
  });
});

describe('adding parts', () => {
  it('shows bulk-created parts on the board and rejects songs from another program', async () => {
    const session = await signup('parts-co', 'Parts Co');
    const api = (method: 'get' | 'post' | 'delete', url: string) =>
      request(app)[method](`/api/v1${url}`).set(auth(session));
    const flute = (await api('get', '/instruments').expect(200)).body.find((i: { name: string }) => i.name === 'C Flute').id;
    const seasonId = (await api('get', '/seasons').expect(200)).body[0].id;
    const other = (await api('post', '/seasons').send({ name: 'Spring' }).expect(201)).body.id;

    // `librarySongId: null` is a plain new song, not a library copy.
    const song = await api('post', `/seasons/${seasonId}/songs`)
      .send({ title: 'Fresh Song', librarySongId: null })
      .expect(201);
    const created = await api('post', `/seasons/${seasonId}/parts/bulk`)
      .send({ songId: song.body.id, instrumentId: flute, count: 3 })
      .expect(201);
    expect(created.body.created).toBe(3);

    const board = await api('get', `/seasons/${seasonId}/board`).expect(200);
    const onSong = board.body.parts.filter((p: { songId: string }) => p.songId === song.body.id);
    expect(onSong.map((p: { partLabel: string }) => p.partLabel)).toEqual(['1st', '2nd', '3rd']);
    expect(board.body.songs.map((s: { id: string }) => s.id)).toContain(song.body.id);

    // Asking for more adds only the missing numbers instead of failing halfway.
    const more = await api('post', `/seasons/${seasonId}/parts/bulk`)
      .send({ songId: song.body.id, instrumentId: flute, count: 4 })
      .expect(201);
    expect(more.body).toEqual({ created: 1, skipped: 3 });
    await api('post', `/seasons/${seasonId}/parts/bulk`)
      .send({ songId: song.body.id, instrumentId: flute, count: 2 })
      .expect(409);

    // A song from a different (or no) program would create invisible parts.
    await api('post', `/seasons/${other}/parts/bulk`)
      .send({ songId: song.body.id, instrumentId: flute, count: 1 })
      .expect(400);
    await api('post', `/seasons/${seasonId}/parts/bulk`)
      .send({ songId: '000000000000000000000000', instrumentId: flute, count: 1 })
      .expect(400);
    await api('post', `/seasons/${seasonId}/parts`)
      .send({ songId: song.body.id, instrumentId: '000000000000000000000000', partNumber: 9 })
      .expect(400);
    const otherBoard = await api('get', `/seasons/${other}/board`).expect(200);
    expect(otherBoard.body.parts).toHaveLength(0);
  });
});

describe('user profile', () => {
  it('returns user info, memberships, tenant plan/limits and subscription', async () => {
    await request(app).get('/api/v1/profile').expect(401);

    const session = await signup('profile-co', 'Profile Co');
    const initial = await request(app).get('/api/v1/profile').set(auth(session)).expect(200);
    expect(initial.body.user).toMatchObject({
      name: 'Profile Co Director',
      email: 'owner@profile-co.example.org',
      role: 'owner',
      isPlatformAdmin: false,
    });
    expect(initial.body.user.emailVerifiedAt).toBeTruthy();
    expect(initial.body.user.memberships).toEqual([
      expect.objectContaining({ slug: 'profile-co', name: 'Profile Co', role: 'owner' }),
    ]);
    expect(initial.body.tenant).toMatchObject({
      name: 'Profile Co',
      slug: 'profile-co',
      status: 'trialing',
      plan: 'free',
      trialExpired: false,
    });
    expect(initial.body.tenant.limits).toMatchObject({
      maxParts: expect.any(Number),
      maxMusicians: expect.any(Number),
      maxSongs: expect.any(Number),
      maxSeats: expect.any(Number),
    });
    expect(initial.body.subscription).toBeNull();

    // Activate a subscription and confirm GET /profile reflects it.
    await request(app)
      .post('/api/v1/billing/checkout')
      .set(auth(session))
      .send({ planKey: 'annual' })
      .expect(201);

    const withSub = await request(app).get('/api/v1/profile').set(auth(session)).expect(200);
    expect(withSub.body.tenant).toMatchObject({ plan: 'annual', status: 'active' });
    expect(withSub.body.subscription).toMatchObject({
      planKey: 'annual',
      status: 'active',
    });
    expect(withSub.body.subscription.currentPeriodEnd).toBeTruthy();
  });

  it('updates display name while ignoring email changes', async () => {
    const session = await signIn('profile-co');

    // Missing name is rejected even if email is supplied.
    await request(app)
      .patch('/api/v1/profile')
      .set(auth(session))
      .send({ email: 'other@profile-co.example.org' })
      .expect(400);

    const updated = await request(app)
      .patch('/api/v1/profile')
      .set(auth(session))
      .send({ name: 'Jordan Director', email: 'other@profile-co.example.org' })
      .expect(200);
    expect(updated.body).toMatchObject({
      name: 'Jordan Director',
      email: 'owner@profile-co.example.org',
    });

    const profile = await request(app).get('/api/v1/profile').set(auth(session)).expect(200);
    expect(profile.body.user.name).toBe('Jordan Director');
    expect(profile.body.user.email).toBe('owner@profile-co.example.org');

    // Session refresh (/auth/me) must succeed, reflect the updated name, and not extend the bearer token.
    const me = await request(app).get('/api/v1/auth/me').set(auth(session)).expect(200);
    expect(me.body.user.name).toBe('Jordan Director');
    expect(me.body.user.isPlatformAdmin).toBe(false);
    expect(me.body.accessToken).toBe(session.accessToken);
  });

  it('changes password, rejects wrong current password, and invalidates other sessions', async () => {
    const email = 'owner@profile-co.example.org';
    const otherDevice = request.agent(app);
    await otherDevice
      .post('/api/v1/auth/login')
      .send({ email, password: 'SuperSecret123', tenantSlug: 'profile-co' })
      .expect(200);

    const session = await signIn('profile-co');

    // Wrong current password is rejected.
    await request(app)
      .post('/api/v1/profile/change-password')
      .set(auth(session))
      .send({ currentPassword: 'WrongPassword123', newPassword: 'BrandNewPassword456' })
      .expect(400);

    // Weak new password is rejected.
    await request(app)
      .post('/api/v1/profile/change-password')
      .set(auth(session))
      .send({ currentPassword: 'SuperSecret123', newPassword: 'short' })
      .expect(400);

    // Valid change succeeds and revokes refresh tokens for other sessions.
    await request(app)
      .post('/api/v1/profile/change-password')
      .set(auth(session))
      .send({ currentPassword: 'SuperSecret123', newPassword: 'BrandNewPassword456' })
      .expect(204);

    await otherDevice.post('/api/v1/auth/refresh').set('x-tenant-slug', 'profile-co').expect(401);
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'SuperSecret123', tenantSlug: 'profile-co' })
      .expect(401);
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'BrandNewPassword456', tenantSlug: 'profile-co' })
      .expect(200);
  });

  it('surfaces isPlatformAdmin on session and profile responses', async () => {
    const email = 'owner@profile-co.example.org';
    const agent = request.agent(app);

    const regularLogin = await agent
      .post('/api/v1/auth/login')
      .send({ email, password: 'BrandNewPassword456', tenantSlug: 'profile-co' })
      .expect(200);
    expect(regularLogin.body.user.isPlatformAdmin).toBe(false);

    const regularRefresh = await agent
      .post('/api/v1/auth/refresh')
      .set('x-tenant-slug', 'profile-co')
      .expect(200);
    expect(regularRefresh.body.user.isPlatformAdmin).toBe(false);

    const { PlatformUser } = await platform();
    await PlatformUser.updateOne({ email }, { $set: { isPlatformAdmin: true } });

    const adminLogin = await agent
      .post('/api/v1/auth/login')
      .send({ email, password: 'BrandNewPassword456', tenantSlug: 'profile-co' })
      .expect(200);
    expect(adminLogin.body.user.isPlatformAdmin).toBe(true);

    const adminRefresh = await agent
      .post('/api/v1/auth/refresh')
      .set('x-tenant-slug', 'profile-co')
      .expect(200);
    expect(adminRefresh.body.user.isPlatformAdmin).toBe(true);

    const adminHeaders = { Authorization: `Bearer ${adminRefresh.body.accessToken as string}` };
    const adminMe = await request(app).get('/api/v1/auth/me').set(adminHeaders).expect(200);
    expect(adminMe.body.user.isPlatformAdmin).toBe(true);

    const adminProfile = await request(app).get('/api/v1/profile').set(adminHeaders).expect(200);
    expect(adminProfile.body.user.isPlatformAdmin).toBe(true);
  });

  it('auto-grants and persists isPlatformAdmin for emails in PLATFORM_ADMIN_EMAILS', async () => {
    const { PlatformUser } = await platform();

    // Signup verification grants bootstrap admin immediately when email is configured.
    const adminSession = await signup('bootstrap-admin', 'Bootstrap Admin');
    await request(app).get('/api/v1/admin/tenants').set(auth(adminSession)).expect(200);

    // Simulate an existing non-admin user whose email was later added to PLATFORM_ADMIN_EMAILS.
    const adminEmail = 'owner@bootstrap-admin.example.org';
    await PlatformUser.updateOne({ email: adminEmail }, { $set: { isPlatformAdmin: false } });

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: adminEmail, password: 'SuperSecret123', tenantSlug: 'bootstrap-admin' })
      .expect(200);
    expect(loginRes.body.user.isPlatformAdmin).toBe(true);

    await request(app)
      .get('/api/v1/admin/tenants')
      .set({ Authorization: `Bearer ${loginRes.body.accessToken as string}` })
      .expect(200);

    const persistedAfterLogin = await PlatformUser.findOne({ email: adminEmail }).lean();
    expect(persistedAfterLogin?.isPlatformAdmin).toBe(true);

    // Refresh also grants and persists bootstrap admin if the DB flag was false.
    await signup('bootstrap-refresh', 'Bootstrap Refresh');
    const refreshEmail = 'owner@bootstrap-refresh.example.org';
    const refreshAgent = request.agent(app);
    await refreshAgent
      .post('/api/v1/auth/login')
      .send({ email: refreshEmail, password: 'SuperSecret123', tenantSlug: 'bootstrap-refresh' })
      .expect(200);
    await PlatformUser.updateOne({ email: refreshEmail }, { $set: { isPlatformAdmin: false } });

    const refreshRes = await refreshAgent
      .post('/api/v1/auth/refresh')
      .set('x-tenant-slug', 'bootstrap-refresh')
      .expect(200);
    expect(refreshRes.body.user.isPlatformAdmin).toBe(true);
    await request(app)
      .get('/api/v1/admin/tenants')
      .set({ Authorization: `Bearer ${refreshRes.body.accessToken as string}` })
      .expect(200);
    const persistedAfterRefresh = await PlatformUser.findOne({ email: refreshEmail }).lean();
    expect(persistedAfterRefresh?.isPlatformAdmin).toBe(true);

    // A user not in PLATFORM_ADMIN_EMAILS remains non-admin and cannot access admin routes.
    const regularLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'owner@choir-a.example.org', password: 'SuperSecret123', tenantSlug: 'choir-a' })
      .expect(200);
    expect(regularLogin.body.user.isPlatformAdmin).toBe(false);
    await request(app)
      .get('/api/v1/admin/tenants')
      .set({ Authorization: `Bearer ${regularLogin.body.accessToken as string}` })
      .expect(403);
    const regularUser = await PlatformUser.findOne({ email: 'owner@choir-a.example.org' }).lean();
    expect(regularUser?.isPlatformAdmin).toBe(false);
  });
});

describe('workspace instruments', () => {
  it('lets workspace owners add and delete instruments, blocking deletion while in use', async () => {
    const session = await signIn('choir-a');
    const created = await request(app)
      .post('/api/v1/instruments')
      .set(auth(session))
      .send({ name: 'Treble Flute' })
      .expect(201);
    expect(created.body).toMatchObject({ name: 'Treble Flute', key: 'treble_flute' });

    // Duplicate name/key is rejected cleanly.
    await request(app)
      .post('/api/v1/instruments')
      .set(auth(session))
      .send({ name: 'Treble Flute' })
      .expect(400);

    // Deleting an instrument referenced by a part is rejected with 409.
    const seasons = await request(app).get('/api/v1/seasons').set(auth(session)).expect(200);
    const seasonId = seasons.body[0].id as string;
    const song = await request(app)
      .post(`/api/v1/seasons/${seasonId}/songs`)
      .set(auth(session))
      .send({ title: 'Instrument Guard Song' })
      .expect(201);
    const part = await request(app)
      .post(`/api/v1/seasons/${seasonId}/parts`)
      .set(auth(session))
      .send({ songId: song.body.id, instrumentId: created.body.id, partNumber: 1 })
      .expect(201);

    await request(app)
      .delete(`/api/v1/instruments/${created.body.id}`)
      .set(auth(session))
      .expect(409);

    // Add a musician ranking for the instrument (and unset groupPreferences to mirror legacy docs),
    // remove the part, then delete the instrument.
    const musician = await request(app)
      .post('/api/v1/musicians')
      .set(auth(session))
      .send({
        name: 'Treble Player',
        email: 'treble@choir-a.example.org',
        instruments: [{ instrumentId: created.body.id, rank: 1 }],
      })
      .expect(201);

    const { getTenantModels } = await import('../src/db/tenantRegistry.js');
    const tenant = await (await platform()).Tenant.findOne({ slug: 'choir-a' }).lean();
    const tenantDb = getTenantModels(tenant!.dbName);
    await tenantDb.Musician.collection.updateOne(
      { email: 'treble@choir-a.example.org' },
      { $unset: { groupPreferences: '' } },
    );

    await request(app).delete(`/api/v1/parts/${part.body.id}`).set(auth(session)).expect(204);
    await request(app)
      .delete(`/api/v1/instruments/${created.body.id}`)
      .set(auth(session))
      .expect(204);

    // Instrument is gone and dangling ranking was cleaned up from the musician.
    const list = await request(app).get('/api/v1/instruments').set(auth(session)).expect(200);
    expect(list.body.some((i: { id: string }) => i.id === created.body.id)).toBe(false);

    const musicians = await request(app).get('/api/v1/musicians').set(auth(session)).expect(200);
    const updatedMusician = musicians.body.find((m: { id: string }) => m.id === musician.body.id);
    expect(updatedMusician.instruments).toEqual([]);

    // Deleting a non-existent or already-deleted instrument returns 404.
    await request(app)
      .delete(`/api/v1/instruments/${created.body.id}`)
      .set(auth(session))
      .expect(404);

    // Updating a part to a deleted (inactive) instrument is rejected with 400.
    const activeInstrument = list.body[0];
    const activePart = await request(app)
      .post(`/api/v1/seasons/${seasonId}/parts`)
      .set(auth(session))
      .send({ songId: song.body.id, instrumentId: activeInstrument.id, partNumber: 1 })
      .expect(201);
    await request(app)
      .patch(`/api/v1/parts/${activePart.body.id}`)
      .set(auth(session))
      .send({ instrumentId: created.body.id })
      .expect(400);
    await request(app).delete(`/api/v1/parts/${activePart.body.id}`).set(auth(session)).expect(204);

    // Deleting an unused default instrument persists across startup default seeding
    // and can be re-added later via POST /instruments.
    const defaultContrabass = list.body.find((i: { key: string }) => i.key === 'contrabass_flute');
    expect(defaultContrabass).toBeDefined();
    await request(app)
      .delete(`/api/v1/instruments/${defaultContrabass.id}`)
      .set(auth(session))
      .expect(204);

    const { upgradeExistingTenants } = await import('../src/services/provisioning.js');
    await upgradeExistingTenants();

    const afterUpgrade = await request(app).get('/api/v1/instruments').set(auth(session)).expect(200);
    expect(afterUpgrade.body.some((i: { key: string }) => i.key === 'contrabass_flute')).toBe(false);

    const readded = await request(app)
      .post('/api/v1/instruments')
      .set(auth(session))
      .send({ name: 'Contrabass Flute' })
      .expect(201);
    expect(readded.body.key).toBe('contrabass_flute');
  });
});

describe('platform admin routes', () => {
  async function createAdminAndRegular() {
    await signup('adm-staff', 'Admin Staff');
    const { PlatformUser } = await platform();
    await PlatformUser.updateOne(
      { email: 'owner@adm-staff.example.org' },
      { $set: { isPlatformAdmin: true } },
    );
    const admin = await signIn('adm-staff');
    const regular = await signup('adm-user', 'Regular User');
    return { admin, regular };
  }

  it('lists and updates plans for platform admins only, records audit, and checkout uses DB limits', async () => {
    const { admin, regular } = await createAdminAndRegular();

    await request(app).get('/api/v1/admin/plans').set(auth(regular)).expect(403);
    await request(app)
      .patch('/api/v1/admin/plans/annual')
      .set(auth(regular))
      .send({ limits: { maxParts: 1000000, maxMusicians: 1000000, maxSongs: 1000000, maxSeats: 70 } })
      .expect(403);

    const list = await request(app).get('/api/v1/admin/plans').set(auth(admin)).expect(200);
    expect(list.body.map((p: { key: string }) => p.key)).toEqual(['free', 'monthly', 'annual']);

    const annualBefore = list.body.find((p: { key: string }) => p.key === 'annual');
    const patched = await request(app)
      .patch('/api/v1/admin/plans/annual')
      .set(auth(admin))
      .send({
        limits: { ...annualBefore.limits, maxSeats: 70 },
        priceCents: annualBefore.priceCents,
        active: true,
      })
      .expect(200);
    expect(patched.body.limits.maxSeats).toBe(70);

    // Persisted in DB and recorded in AuditLog.
    const { Plan, Tenant, AuditLog } = await platform();
    const persistedPlan = await Plan.findOne({ key: 'annual' }).lean();
    expect(persistedPlan?.limits.maxSeats).toBe(70);

    const audit = await AuditLog.findOne({ action: 'admin.plan_updated', targetId: 'annual' }).lean();
    expect(audit).not.toBeNull();

    // Checkout on a tenant picks up the DB-stored maxSeats (70).
    await request(app)
      .post('/api/v1/billing/checkout')
      .set(auth(regular))
      .send({ planKey: 'annual', discountCode: 'STUDENT30' })
      .expect(201);

    const tenant = await Tenant.findOne({ slug: 'adm-user' }).lean();
    expect(tenant?.limits.maxSeats).toBe(70);
    expect(tenant?.pendingVerification).toBe(true);

    // Restore original annual limits so other tests aren't affected.
    await request(app)
      .patch('/api/v1/admin/plans/annual')
      .set(auth(admin))
      .send({ limits: annualBefore.limits })
      .expect(200);

    // Deactivating a plan blocks quote and checkout instead of falling back to catalog defaults.
    await request(app)
      .patch('/api/v1/admin/plans/monthly')
      .set(auth(admin))
      .send({ active: false })
      .expect(200);
    await request(app)
      .post('/api/v1/billing/quote')
      .set(auth(regular))
      .send({ planKey: 'monthly' })
      .expect(400);
    await request(app)
      .post('/api/v1/billing/checkout')
      .set(auth(regular))
      .send({ planKey: 'monthly' })
      .expect(400);
    await request(app)
      .patch('/api/v1/admin/plans/monthly')
      .set(auth(admin))
      .send({ active: true })
      .expect(200);
  });

  it('returns tenant detail, updates tenant with audit, and verifies discount eligibility', async () => {
    const admin = await signIn('adm-staff');
    const regular = await signIn('adm-user');
    const { Tenant, AuditLog } = await platform();
    const tenant = await Tenant.findOne({ slug: 'adm-user' }).lean();
    const tenantId = String(tenant!._id);

    // Non-platform-admin gets 403 on detail, patch, and verify-discount.
    await request(app).get(`/api/v1/admin/tenants/${tenantId}`).set(auth(regular)).expect(403);
    await request(app)
      .patch(`/api/v1/admin/tenants/${tenantId}`)
      .set(auth(regular))
      .send({ status: 'suspended' })
      .expect(403);
    await request(app)
      .post(`/api/v1/admin/tenants/${tenantId}/verify-discount`)
      .set(auth(regular))
      .expect(403);

    // GET /admin/tenants/:id includes joined discountCode, subscriptions, redemptions, and limits.
    const detail = await request(app)
      .get(`/api/v1/admin/tenants/${tenantId}`)
      .set(auth(admin))
      .expect(200);
    expect(detail.body).toMatchObject({
      id: tenantId,
      slug: 'adm-user',
      contactEmail: 'owner@adm-user.example.org',
      status: 'active',
      plan: 'annual',
      pendingVerification: true,
      discountCode: { code: 'STUDENT30', label: 'Student' },
    });
    expect(detail.body.limits.maxSeats).toBe(70);
    expect(detail.body.subscriptions.length).toBeGreaterThanOrEqual(1);
    expect(detail.body.redemptions.length).toBeGreaterThanOrEqual(1);

    // POST /admin/tenants/:id/verify-discount clears pendingVerification.
    const verified = await request(app)
      .post(`/api/v1/admin/tenants/${tenantId}/verify-discount`)
      .set(auth(admin))
      .expect(200);
    expect(verified.body).toEqual({ id: tenantId, pendingVerification: false });

    // PATCH /admin/tenants/:id updates status, limits, and verificationNotes and logs audit.
    const updated = await request(app)
      .patch(`/api/v1/admin/tenants/${tenantId}`)
      .set(auth(admin))
      .send({
        status: 'past_due',
        limits: { maxParts: 1000000, maxMusicians: 1000000, maxSongs: 1000000, maxSeats: 95 },
        verificationNotes: 'Student ID verified via email',
      })
      .expect(200);
    expect(updated.body.status).toBe('past_due');
    expect(updated.body.limits.maxSeats).toBe(95);
    expect(updated.body.verificationNotes).toBe('Student ID verified via email');

    const persisted = await Tenant.findById(tenantId).lean();
    expect(persisted?.status).toBe('past_due');
    expect(persisted?.limits.maxSeats).toBe(95);
    expect(persisted?.verificationNotes).toBe('Student ID verified via email');
    expect(persisted?.pendingVerification).toBe(false);

    const audit = await AuditLog.findOne({ action: 'admin.tenant_updated', targetId: tenantId }).lean();
    expect(audit).not.toBeNull();

    // Platform admin cannot suspend their own signed-in workspace.
    const adminTenant = await Tenant.findOne({ slug: 'adm-staff' }).lean();
    await request(app)
      .patch(`/api/v1/admin/tenants/${String(adminTenant!._id)}`)
      .set(auth(admin))
      .send({ status: 'suspended' })
      .expect(400);
  });
});

describe('workstreams A–E API endpoints', () => {
  it('validates doublingSplit sum=100, persists printed_part + notes, enforces printed_part on form update, and migrates old forms', async () => {
    const session = await signup('ws-intake', 'WS Intake Choir');
    const forms = await request(app).get('/api/v1/forms').set(auth(session)).expect(200);
    const formId = forms.body[0].id;
    const formDetail = await request(app).get(`/api/v1/forms/${formId}`).set(auth(session)).expect(200);

    // Default form has instruments above doubling and includes printed_part.
    const fields = formDetail.body.fields as { key: string; role: string | null; order: number; enabled: boolean; required: boolean }[];
    const instField = fields.find((f) => f.role === 'instruments')!;
    const dblField = fields.find((f) => f.role === 'doubling')!;
    const printedField = fields.find((f) => f.role === 'printed_part')!;
    expect(instField.order).toBeLessThan(dblField.order);
    expect(printedField).toBeDefined();
    expect(printedField.required).toBe(true);

    // Cannot disable or remove printed_part role on form update.
    await request(app)
      .put(`/api/v1/forms/${formId}`)
      .set(auth(session))
      .send({
        title: formDetail.body.title,
        slug: formDetail.body.slug,
        status: 'open',
        fields: fields.map((f) => (f.role === 'printed_part' ? { ...f, enabled: false } : f)),
      })
      .expect(400);

    // Can toggle printed_part required flag and open the form.
    await request(app)
      .put(`/api/v1/forms/${formId}`)
      .set(auth(session))
      .send({
        title: formDetail.body.title,
        slug: formDetail.body.slug,
        status: 'open',
        fields: fields.map((f) => (f.role === 'printed_part' ? { ...f, required: true } : f)),
      })
      .expect(200);

    const publicForm = await request(app)
      .get('/api/v1/public/forms/registration')
      .set('x-tenant-slug', 'ws-intake')
      .expect(200);
    const flute = publicForm.body.instruments.find((i: { name: string }) => i.name === 'C Flute');
    const picc = publicForm.body.instruments.find((i: { name: string }) => i.name === 'Piccolo');

    // Doubling split summing to != 100 is rejected.
    await request(app)
      .post('/api/v1/public/forms/registration/responses')
      .set('x-tenant-slug', 'ws-intake')
      .send({
        answers: {
          name: 'Bad Split',
          email: 'badsplit@example.org',
          phone: '555-0100',
          member_status: 'yes',
          rehearsal_attendance: 'yes',
          instruments: [flute.id, picc.id],
          doubling: 'yes',
          doublingSplit: [
            { instrumentId: flute.id, percent: 60 },
            { instrumentId: picc.id, percent: 30 },
          ],
          experience: 'intermediate_advanced',
          difficulty: 'moderate',
          printed_part: 'yes',
        },
      })
      .expect(400);

    // Valid doubling split summing to 100 + printed_part=yes + notes persists to musician.
    await request(app)
      .post('/api/v1/public/forms/registration/responses')
      .set('x-tenant-slug', 'ws-intake')
      .send({
        answers: {
          name: 'Good Split',
          email: 'goodsplit@example.org',
          phone: '555-0101',
          member_status: 'yes',
          rehearsal_attendance: 'yes',
          instruments: [flute.id, picc.id],
          doubling: 'yes',
          doublingSplit: [
            { instrumentId: flute.id, percent: 70 },
            { instrumentId: picc.id, percent: 30 },
          ],
          experience: 'intermediate_advanced',
          difficulty: 'moderate',
          notes: 'Prefers lower stand',
          printed_part: 'yes',
        },
      })
      .expect(201);

    const musicians = await request(app).get('/api/v1/musicians').set(auth(session)).expect(200);
    expect(musicians.body[0].doublingSplit).toEqual([
      { instrumentId: flute.id, percent: 70 },
      { instrumentId: picc.id, percent: 30 },
    ]);
    expect(musicians.body[0].experienceLevel).toBe('intermediate_advanced');
    expect(musicians.body[0].notes).toBe('Prefers lower stand');
    expect(musicians.body[0].needsPrintedPart).toBe(true);

    // PUT /musicians/:id updates notes and difficultyPreference.
    await request(app)
      .put(`/api/v1/musicians/${musicians.body[0].id}`)
      .set(auth(session))
      .send({
        name: 'Good Split',
        email: 'goodsplit@example.org',
        instruments: musicians.body[0].instruments,
        willingToDouble: true,
        experienceLevel: 'intermediate_advanced',
        difficultyPreference: 'challenging',
        notes: 'Updated director note',
        maxAssignments: null,
        active: true,
      })
      .expect(200);
    const afterPut = await request(app).get('/api/v1/musicians').set(auth(session)).expect(200);
    expect(afterPut.body[0].notes).toBe('Updated director note');
    expect(afterPut.body[0].difficultyPreference).toBe('challenging');

    // Startup migration restores missing printed_part, swaps doubling/instruments order, and adds intermediate_advanced.
    const { getBaseConnection } = await import('../src/db/connection.js');
    const { platformModels } = await import('../src/models/platform.js');
    const { getTenantModels } = await import('../src/db/tenantRegistry.js');
    const { migrateIntakeForms } = await import('../src/services/preferences.js');
    const tenant = await platformModels(getBaseConnection()).Tenant.findOne({ slug: 'ws-intake' });
    const db = getTenantModels(tenant!.dbName);
    await db.IntakeForm.updateOne(
      { _id: formId },
      {
        $set: {
          fields: fields
            .filter((f) => f.role !== 'printed_part')
            .map((f) => {
              if (f.role === 'instruments') return { ...f, order: 7 };
              if (f.role === 'doubling') return { ...f, order: 5 };
              return f;
            }),
        },
      },
    );
    await migrateIntakeForms(db);
    const migrated = await db.IntakeForm.findById(formId).lean();
    const migratedPrinted = migrated!.fields.find((f) => f.role === 'printed_part');
    const migratedInst = migrated!.fields.find((f) => f.role === 'instruments');
    const migratedDbl = migrated!.fields.find((f) => f.role === 'doubling');
    expect(migratedPrinted).toBeDefined();
    expect(migratedPrinted!.enabled).toBe(true);
    expect(migratedInst!.order).toBeLessThan(migratedDbl!.order);
  });

  it('supports library song search, per-song bulk lock/unlock, and printed-parts CSV + ZIP exports with missing-file manifest', async () => {
    const session = await signup('ws-exports', 'WS Exports Choir');
    const [seasonsRes, instrumentsRes] = await Promise.all([
      request(app).get('/api/v1/seasons').set(auth(session)).expect(200),
      request(app).get('/api/v1/instruments').set(auth(session)).expect(200),
    ]);
    const seasonId = seasonsRes.body[0].id;
    const flute = instrumentsRes.body.find((i: { name: string }) => i.name === 'C Flute');
    const picc = instrumentsRes.body.find((i: { name: string }) => i.name === 'Piccolo');

    // Create two songs (each auto-creates a LibrarySong).
    const song1 = await request(app)
      .post(`/api/v1/seasons/${seasonId}/songs`)
      .set(auth(session))
      .send({ title: 'Syrinx, Suite', composer: 'Debussy' })
      .expect(201);
    await request(app)
      .post(`/api/v1/seasons/${seasonId}/songs`)
      .set(auth(session))
      .send({ title: 'Alla Breve', composer: 'Bach' })
      .expect(201);

    // Search library songs by title substring (case-insensitive).
    const searchRes = await request(app)
      .get('/api/v1/library/songs?search=syrinx')
      .set(auth(session))
      .expect(200);
    expect(searchRes.body).toHaveLength(1);
    expect(searchRes.body[0].title).toBe('Syrinx, Suite');
    const librarySongId = searchRes.body[0].id as string;

    // Add two parts to song1: C Flute 1st and Piccolo 1st.
    const partFlute = await request(app)
      .post(`/api/v1/seasons/${seasonId}/parts`)
      .set(auth(session))
      .send({ songId: song1.body.id, instrumentId: flute.id, partNumber: 1, difficulty: 'easier', minPlayers: 1, maxPlayers: 1 })
      .expect(201);
    const partPicc = await request(app)
      .post(`/api/v1/seasons/${seasonId}/parts`)
      .set(auth(session))
      .send({ songId: song1.body.id, instrumentId: picc.id, partNumber: 1, difficulty: 'easier', minPlayers: 1, maxPlayers: 1 })
      .expect(201);

    // Upload a PDF for C Flute 1st only (leave Piccolo 1st missing).
    const fakePdf = Buffer.from('%PDF-1.4\n%test\n%%EOF\n');
    await request(app)
      .post(`/api/v1/library/songs/${librarySongId}/files?instrumentId=${flute.id}&partNumber=1`)
      .set(auth(session))
      .attach('file', fakePdf, { filename: 'syrinx-flute-1.pdf', contentType: 'application/pdf' })
      .expect(201);

    // Create two musicians: Alice needs printed parts, Bob does not.
    const alice = await request(app)
      .post('/api/v1/musicians')
      .set(auth(session))
      .send({
        name: 'Alice, Print',
        email: 'alice@example.org',
        instruments: [
          { instrumentId: flute.id, rank: 1 },
          { instrumentId: picc.id, rank: 2 },
        ],
        willingToDouble: true,
        needsPrintedPart: true,
      })
      .expect(201);
    const bob = await request(app)
      .post('/api/v1/musicians')
      .set(auth(session))
      .send({
        name: 'Bob Digital',
        email: 'bob@example.org',
        instruments: [{ instrumentId: flute.id, rank: 1 }],
        needsPrintedPart: false,
      })
      .expect(201);

    // Place Alice on both parts, Bob on C Flute 1st.
    await request(app)
      .post(`/api/v1/seasons/${seasonId}/assignments`)
      .set(auth(session))
      .send({ partId: partFlute.body.id, musicianId: alice.body.id })
      .expect(201);
    await request(app)
      .post(`/api/v1/seasons/${seasonId}/assignments`)
      .set(auth(session))
      .send({ partId: partPicc.body.id, musicianId: alice.body.id })
      .expect(201);
    await request(app)
      .post(`/api/v1/seasons/${seasonId}/assignments`)
      .set(auth(session))
      .send({ partId: partFlute.body.id, musicianId: bob.body.id })
      .expect(201);

    // Bulk lock all assignments for song1.
    const lockRes = await request(app)
      .post(`/api/v1/seasons/${seasonId}/songs/${song1.body.id}/lock`)
      .set(auth(session))
      .send({ locked: true })
      .expect(200);
    expect(lockRes.body).toEqual({ updated: 3, locked: true });

    const boardLocked = await request(app)
      .get(`/api/v1/seasons/${seasonId}/board`)
      .set(auth(session))
      .expect(200);
    const lockedFlags = boardLocked.body.parts.flatMap((p: { assignments: { locked: boolean }[] }) =>
      p.assignments.map((a) => a.locked),
    );
    expect(lockedFlags).toEqual([true, true, true]);

    // Bulk unlock all assignments for song1.
    const unlockRes = await request(app)
      .post(`/api/v1/seasons/${seasonId}/songs/${song1.body.id}/lock`)
      .set(auth(session))
      .send({ locked: false })
      .expect(200);
    expect(unlockRes.body).toEqual({ updated: 3, locked: false });

    // CSV export includes Alice (properly CSV-escaped) and excludes Bob.
    const csvRes = await request(app)
      .get(`/api/v1/seasons/${seasonId}/printed-parts.csv`)
      .set(auth(session))
      .expect(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('"Alice, Print"');
    expect(csvRes.text).toContain('"Syrinx, Suite"');
    expect(csvRes.text).not.toContain('Bob Digital');

    // ZIP export succeeds despite missing Piccolo PDF, contains PDF + manifest.csv with missing flag.
    const zipRes = await request(app)
      .get(`/api/v1/seasons/${seasonId}/printed-parts.zip`)
      .set(auth(session))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(zipRes.headers['content-type']).toContain('application/zip');
    const buf = zipRes.body as Buffer;
    // ZIP magic bytes PK\x03\x04
    expect(buf.subarray(0, 4).toString('binary')).toBe('PK\x03\x04');
    // Filename entries appear in the ZIP central directory.
    const zipText = buf.toString('latin1');
    expect(zipText).toContain('manifest.csv');
    expect(zipText).toContain('syrinx-flute-1.pdf');
  });

  it('unassigns parts per song with includeLocked false/true without touching other songs or seasons', async () => {
    const session = await signup('ws-unassign', 'WS Unassign Choir');
    const [seasonsRes, instrumentsRes] = await Promise.all([
      request(app).get('/api/v1/seasons').set(auth(session)).expect(200),
      request(app).get('/api/v1/instruments').set(auth(session)).expect(200),
    ]);
    const season1Id = seasonsRes.body[0].id as string;
    const season2Res = await request(app)
      .post('/api/v1/seasons')
      .set(auth(session))
      .send({ name: 'Second Season' })
      .expect(201);
    const season2Id = season2Res.body.id as string;
    const flute = instrumentsRes.body.find((i: { name: string }) => i.name === 'C Flute');

    const [songA, songB, songOtherSeason] = await Promise.all([
      request(app).post(`/api/v1/seasons/${season1Id}/songs`).set(auth(session)).send({ title: 'Song A' }).expect(201),
      request(app).post(`/api/v1/seasons/${season1Id}/songs`).set(auth(session)).send({ title: 'Song B' }).expect(201),
      request(app).post(`/api/v1/seasons/${season2Id}/songs`).set(auth(session)).send({ title: 'Song C' }).expect(201),
    ]);

    const [partA1, partA2, partB1, partC1] = await Promise.all([
      request(app)
        .post(`/api/v1/seasons/${season1Id}/parts`)
        .set(auth(session))
        .send({ songId: songA.body.id, instrumentId: flute.id, partNumber: 1, difficulty: 'easier', minPlayers: 1, maxPlayers: 1 })
        .expect(201),
      request(app)
        .post(`/api/v1/seasons/${season1Id}/parts`)
        .set(auth(session))
        .send({ songId: songA.body.id, instrumentId: flute.id, partNumber: 2, difficulty: 'easier', minPlayers: 1, maxPlayers: 1 })
        .expect(201),
      request(app)
        .post(`/api/v1/seasons/${season1Id}/parts`)
        .set(auth(session))
        .send({ songId: songB.body.id, instrumentId: flute.id, partNumber: 1, difficulty: 'easier', minPlayers: 1, maxPlayers: 1 })
        .expect(201),
      request(app)
        .post(`/api/v1/seasons/${season2Id}/parts`)
        .set(auth(session))
        .send({ songId: songOtherSeason.body.id, instrumentId: flute.id, partNumber: 1, difficulty: 'easier', minPlayers: 1, maxPlayers: 1 })
        .expect(201),
    ]);

    const [m1, m2] = await Promise.all([
      request(app)
        .post('/api/v1/musicians')
        .set(auth(session))
        .send({ name: 'M1', email: 'm1@unassign.example.org', instruments: [{ instrumentId: flute.id, rank: 1 }] })
        .expect(201),
      request(app)
        .post('/api/v1/musicians')
        .set(auth(session))
        .send({ name: 'M2', email: 'm2@unassign.example.org', instruments: [{ instrumentId: flute.id, rank: 1 }] })
        .expect(201),
    ]);

    const a1 = await request(app)
      .post(`/api/v1/seasons/${season1Id}/assignments`)
      .set(auth(session))
      .send({ partId: partA1.body.id, musicianId: m1.body.id })
      .expect(201);
    await request(app)
      .post(`/api/v1/seasons/${season1Id}/assignments`)
      .set(auth(session))
      .send({ partId: partA2.body.id, musicianId: m2.body.id })
      .expect(201);
    await request(app)
      .post(`/api/v1/seasons/${season1Id}/assignments`)
      .set(auth(session))
      .send({ partId: partB1.body.id, musicianId: m1.body.id })
      .expect(201);
    await request(app)
      .post(`/api/v1/seasons/${season2Id}/assignments`)
      .set(auth(session))
      .send({ partId: partC1.body.id, musicianId: m1.body.id })
      .expect(201);

    // Lock only a1 in Song A.
    await request(app)
      .post(`/api/v1/assignments/${a1.body.id}/lock`)
      .set(auth(session))
      .send({ locked: true })
      .expect(200);

    // includeLocked: false removes only unlocked partA2 in Song A.
    const unlockedRes = await request(app)
      .delete(`/api/v1/seasons/${season1Id}/songs/${songA.body.id}/assignments`)
      .set(auth(session))
      .send({ includeLocked: false })
      .expect(200);
    expect(unlockedRes.body).toEqual({ deleted: 1 });

    const boardAfterUnlocked = await request(app)
      .get(`/api/v1/seasons/${season1Id}/board`)
      .set(auth(session))
      .expect(200);
    const partById = new Map<string, { assignments: unknown[] }>(
      boardAfterUnlocked.body.parts.map((p: { id: string; assignments: unknown[] }) => [p.id, p]),
    );
    expect(partById.get(partA1.body.id)?.assignments).toHaveLength(1);
    expect(partById.get(partA2.body.id)?.assignments).toHaveLength(0);
    expect(partById.get(partB1.body.id)?.assignments).toHaveLength(1);

    // includeLocked: true removes remaining locked partA1 in Song A, leaves Song B & Season 2 untouched.
    const allRes = await request(app)
      .delete(`/api/v1/seasons/${season1Id}/songs/${songA.body.id}/assignments`)
      .set(auth(session))
      .send({ includeLocked: true })
      .expect(200);
    expect(allRes.body).toEqual({ deleted: 1 });

    const [board1Final, board2Final] = await Promise.all([
      request(app).get(`/api/v1/seasons/${season1Id}/board`).set(auth(session)).expect(200),
      request(app).get(`/api/v1/seasons/${season2Id}/board`).set(auth(session)).expect(200),
    ]);
    const finalParts1 = new Map<string, { assignments: unknown[] }>(
      board1Final.body.parts.map((p: { id: string; assignments: unknown[] }) => [p.id, p]),
    );
    expect(finalParts1.get(partA1.body.id)?.assignments).toHaveLength(0);
    expect(finalParts1.get(partB1.body.id)?.assignments).toHaveLength(1);
    expect(board2Final.body.parts[0].assignments).toHaveLength(1);
  });
});

describe('tenant admin and scoped roles (Assistant & Librarian)', () => {
  async function inviteAndAccept(
    inviter: Session,
    email: string,
    role: string,
    name: string,
  ): Promise<{ session: Session; userId: string }> {
    const invited = await captureEmails(() =>
      request(app)
        .post('/api/v1/tenant-admin/invites')
        .set(auth(inviter))
        .send({ email, role })
        .expect(201),
    );
    const mail = invited.emails.find((e) => e.to === email);
    expect(mail).toBeDefined();
    const token = linkToken(mail!.text, 'accept-invite');
    const accepted = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token, name, password: 'SuperSecret123' })
      .expect(201);
    expect(accepted.body.user.role).toBe(role);
    return {
      session: { accessToken: accepted.body.accessToken, slug: inviter.slug },
      userId: accepted.body.user.id,
    };
  }

  it('enforces scoped permissions for director, assistant, librarian, admin, and owner', async () => {
    const owner = await signup('roles-co', 'Roles Co');
    const [seasons, instruments] = await Promise.all([
      request(app).get('/api/v1/seasons').set(auth(owner)).expect(200),
      request(app).get('/api/v1/instruments').set(auth(owner)).expect(200),
    ]);
    const seasonId = seasons.body[0].id as string;
    const fluteId = instruments.body[0].id as string;

    const { session: admin } = await inviteAndAccept(owner, 'admin@roles-co.example.org', 'admin', 'Alex Admin');
    const { session: director } = await inviteAndAccept(owner, 'director@roles-co.example.org', 'director', 'Dana Director');
    const { session: assistant } = await inviteAndAccept(owner, 'assistant@roles-co.example.org', 'assistant', 'Sam Assistant');
    const { session: librarian } = await inviteAndAccept(owner, 'librarian@roles-co.example.org', 'librarian', 'Lee Librarian');

    // Director cannot invite or access tenant-admin/team endpoints.
    await request(app)
      .post('/api/v1/tenant-admin/invites')
      .set(auth(director))
      .send({ email: 'nope@roles-co.example.org', role: 'viewer' })
      .expect(403);
    await request(app)
      .post('/api/v1/team/invites')
      .set(auth(director))
      .send({ email: 'nope@roles-co.example.org', role: 'viewer' })
      .expect(403);
    await request(app).get('/api/v1/tenant-admin/members').set(auth(director)).expect(403);
    await request(app).get('/api/v1/team').set(auth(director)).expect(403);

    // Owner cannot be invited.
    await request(app)
      .post('/api/v1/tenant-admin/invites')
      .set(auth(owner))
      .send({ email: 'second-owner@roles-co.example.org', role: 'owner' })
      .expect(400);

    // Librarian can CRUD library songs, but gets 403 on assignments, catalog mutations, team, and billing.
    const createdLib = await request(app)
      .post('/api/v1/library/songs')
      .set(auth(librarian))
      .send({ title: 'Librarian Piece', composer: 'Bach', parts: [] })
      .expect(201);
    await request(app)
      .patch(`/api/v1/library/songs/${createdLib.body.id}`)
      .set(auth(librarian))
      .send({ composer: 'J.S. Bach' })
      .expect(200);
    await request(app)
      .delete(`/api/v1/library/songs/${createdLib.body.id}`)
      .set(auth(librarian))
      .expect(204);

    await request(app).post(`/api/v1/seasons/${seasonId}/runs`).set(auth(librarian)).send({}).expect(403);
    await request(app).post('/api/v1/seasons').set(auth(librarian)).send({ name: 'Blocked' }).expect(403);
    await request(app)
      .post('/api/v1/musicians')
      .set(auth(librarian))
      .send({ name: 'Blocked Player', email: 'blocked@roles-co.example.org' })
      .expect(403);
    await request(app).get('/api/v1/tenant-admin/members').set(auth(librarian)).expect(403);
    await request(app)
      .post('/api/v1/billing/checkout')
      .set(auth(librarian))
      .send({ planKey: 'monthly' })
      .expect(403);

    // Assistant can manage musicians and seasons, but gets 403 on library mutations, team, and billing.
    await request(app)
      .post('/api/v1/seasons')
      .set(auth(assistant))
      .send({ name: 'Assistant Season' })
      .expect(201);
    await request(app)
      .post('/api/v1/musicians')
      .set(auth(assistant))
      .send({
        name: 'Assisted Player',
        email: 'assisted@roles-co.example.org',
        instruments: [{ instrumentId: fluteId, rank: 1 }],
      })
      .expect(201);
    await request(app)
      .post('/api/v1/library/songs')
      .set(auth(assistant))
      .send({ title: 'Blocked Lib', parts: [] })
      .expect(403);
    await request(app).get('/api/v1/tenant-admin/members').set(auth(assistant)).expect(403);
    await request(app)
      .post('/api/v1/billing/checkout')
      .set(auth(assistant))
      .send({ planKey: 'monthly' })
      .expect(403);

    // Billing checkout is owner-only (admin and director also get 403).
    await request(app)
      .post('/api/v1/billing/checkout')
      .set(auth(admin))
      .send({ planKey: 'monthly' })
      .expect(403);
    await request(app)
      .post('/api/v1/billing/checkout')
      .set(auth(director))
      .send({ planKey: 'monthly' })
      .expect(403);
    await request(app)
      .post('/api/v1/billing/checkout')
      .set(auth(owner))
      .send({ planKey: 'monthly' })
      .expect(201);
  });

  it('enforces role-change, member-removal, and invite-revocation rules', async () => {
    const owner = await signup('manage-co', 'Manage Co');
    const meOwner = await request(app).get('/api/v1/auth/me').set(auth(owner)).expect(200);
    const ownerId = meOwner.body.user.id as string;

    const { session: admin1, userId: admin1Id } = await inviteAndAccept(
      owner,
      'admin1@manage-co.example.org',
      'admin',
      'Admin One',
    );
    const { userId: admin2Id } = await inviteAndAccept(
      owner,
      'admin2@manage-co.example.org',
      'admin',
      'Admin Two',
    );
    const { session: staffSession, userId: staffId } = await inviteAndAccept(
      admin1,
      'staff@manage-co.example.org',
      'director',
      'Staff User',
    );

    // Nobody can set role to owner (400) or modify/remove the owner (403).
    await request(app)
      .patch(`/api/v1/tenant-admin/members/${staffId}`)
      .set(auth(owner))
      .send({ role: 'owner' })
      .expect(400);
    await request(app)
      .patch(`/api/v1/tenant-admin/members/${ownerId}`)
      .set(auth(owner))
      .send({ role: 'admin' })
      .expect(403);
    await request(app)
      .patch(`/api/v1/tenant-admin/members/${ownerId}`)
      .set(auth(admin1))
      .send({ role: 'director' })
      .expect(403);
    await request(app)
      .delete(`/api/v1/tenant-admin/members/${ownerId}`)
      .set(auth(owner))
      .expect(403);

    // Admin can change a non-admin member's role to assistant/librarian, but cannot grant/revoke admin or remove another admin.
    const updated = await request(app)
      .patch(`/api/v1/tenant-admin/members/${staffId}`)
      .set(auth(admin1))
      .send({ role: 'assistant' })
      .expect(200);
    expect(updated.body.role).toBe('assistant');

    await request(app)
      .patch(`/api/v1/tenant-admin/members/${staffId}`)
      .set(auth(admin1))
      .send({ role: 'admin' })
      .expect(403);
    await request(app)
      .patch(`/api/v1/tenant-admin/members/${admin2Id}`)
      .set(auth(admin1))
      .send({ role: 'director' })
      .expect(403);
    await request(app)
      .delete(`/api/v1/tenant-admin/members/${admin2Id}`)
      .set(auth(admin1))
      .expect(403);

    // Owner CAN grant/revoke admin and remove an admin.
    await request(app)
      .patch(`/api/v1/tenant-admin/members/${staffId}`)
      .set(auth(owner))
      .send({ role: 'admin' })
      .expect(200);
    await request(app)
      .patch(`/api/v1/tenant-admin/members/${staffId}`)
      .set(auth(owner))
      .send({ role: 'librarian' })
      .expect(200);
    // Demotion takes effect immediately on the member's existing access token.
    await request(app).get('/api/v1/tenant-admin/members').set(auth(staffSession)).expect(403);
    await request(app)
      .delete(`/api/v1/tenant-admin/members/${admin2Id}`)
      .set(auth(owner))
      .expect(204);

    // Admin can remove a non-admin member, immediately revoking access on their existing token.
    await request(app)
      .delete(`/api/v1/tenant-admin/members/${staffId}`)
      .set(auth(admin1))
      .expect(204);
    await request(app).get('/api/v1/seasons').set(auth(staffSession)).expect(401);

    // Pending invite can be revoked.
    const pendingInvite = await request(app)
      .post('/api/v1/tenant-admin/invites')
      .set(auth(admin1))
      .send({ email: 'revoke-me@manage-co.example.org', role: 'librarian' })
      .expect(201);
    await request(app)
      .delete(`/api/v1/tenant-admin/invites/${pendingInvite.body.id}`)
      .set(auth(admin1))
      .expect(204);

    const membersRes = await request(app)
      .get('/api/v1/tenant-admin/members')
      .set(auth(owner))
      .expect(200);
    expect(membersRes.body.members.map((m: { id: string }) => m.id).sort()).toEqual(
      [ownerId, admin1Id].sort(),
    );
    expect(membersRes.body.pendingInvites).toHaveLength(0);
  });

  it('exempts non-musician staff from seat limits while counting musician members', async () => {
    const owner = await signup('seats-co', 'Seats Co');
    // Force tenant onto free plan (maxSeats: 1) so seat limits are exercised immediately.
    const { Tenant } = await platform();
    await Tenant.updateOne(
      { slug: 'seats-co' },
      { $set: { status: 'active', plan: 'free', trialEndsAt: null } },
    );

    // Register the owner as a musician -> consumes the single seat (1/1).
    const instruments = await request(app).get('/api/v1/instruments').set(auth(owner)).expect(200);
    const fluteId = instruments.body[0].id as string;
    await request(app)
      .post('/api/v1/musicians')
      .set(auth(owner))
      .send({
        name: 'Owner Musician',
        email: 'owner@seats-co.example.org',
        instruments: [{ instrumentId: fluteId, rank: 1 }],
      })
      .expect(201);

    // Register another musician (not yet a platform user).
    await request(app)
      .post('/api/v1/musicians')
      .set(auth(owner))
      .send({
        name: 'Second Musician',
        email: 'player2@seats-co.example.org',
        instruments: [{ instrumentId: fluteId, rank: 1 }],
      })
      .expect(201);

    // Inviting staff-only accounts (not in Musician collection) succeeds despite 1/1 seat used.
    await request(app)
      .post('/api/v1/tenant-admin/invites')
      .set(auth(owner))
      .send({ email: 'assistant-staff@seats-co.example.org', role: 'assistant' })
      .expect(201);
    await request(app)
      .post('/api/v1/tenant-admin/invites')
      .set(auth(owner))
      .send({ email: 'librarian-staff@seats-co.example.org', role: 'librarian' })
      .expect(201);

    // Inviting someone who IS a registered musician exceeds maxSeats (1) and returns 402.
    const overLimit = await request(app)
      .post('/api/v1/tenant-admin/invites')
      .set(auth(owner))
      .send({ email: 'player2@seats-co.example.org', role: 'director' })
      .expect(402);
    expect(overLimit.body.error.details).toMatchObject({ resource: 'seats', limit: 1, used: 1 });

    // Expired invites for musicians do not consume seats.
    await Tenant.updateOne({ slug: 'seats-co' }, { $set: { 'limits.maxSeats': 2, plan: 'monthly' } });
    const { Invite } = await platform();
    const tenantDoc = await Tenant.findOne({ slug: 'seats-co' }).lean();
    await Invite.create({
      tenantId: tenantDoc!._id,
      email: 'player2@seats-co.example.org',
      role: 'director',
      tokenHash: 'expired-hash-for-seat-test',
      invitedBy: tenantDoc!._id,
      expiresAt: new Date(Date.now() - 60_000),
    });
    await request(app)
      .post('/api/v1/tenant-admin/invites')
      .set(auth(owner))
      .send({ email: 'player2@seats-co.example.org', role: 'director' })
      .expect(201);
  });

  it('emails support via POST /api/v1/contact for authenticated users', async () => {
    const owner = await signup('contact-co', 'Contact Co');

    // Unauthenticated requests are rejected.
    await request(app)
      .post('/api/v1/contact')
      .send({
        name: 'Jane Doe',
        email: 'jane@contact-co.example.org',
        subject: 'Question',
        message: 'Hello there',
      })
      .expect(401);

    // Invalid payloads fail validation.
    await request(app)
      .post('/api/v1/contact')
      .set(auth(owner))
      .send({
        name: 'Jane Doe',
        email: 'not-an-email',
        subject: '',
        message: '',
      })
      .expect(400);

    // Valid submissions email SUPPORT_EMAIL with sender and tenant context.
    const { result, emails } = await captureEmails(() =>
      request(app)
        .post('/api/v1/contact')
        .set(auth(owner))
        .send({
          name: 'Jane Doe',
          email: 'jane@contact-co.example.org',
          subject: 'Need help with parts',
          message: 'How do we add an alto flute part?',
        })
        .expect(200),
    );

    expect(result.body).toEqual({ ok: true });
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({
      to: 'info@scoreassign.com',
      replyTo: 'jane@contact-co.example.org',
      subject: '[ScoreAssign Contact] Need help with parts',
    });
    expect(emails[0]!.text).toContain('Jane Doe');
    expect(emails[0]!.text).toContain('jane@contact-co.example.org');
    expect(emails[0]!.text).toContain('contact-co');
    expect(emails[0]!.text).toContain('How do we add an alto flute part?');
  });
});
