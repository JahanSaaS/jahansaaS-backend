import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app';

let baseUrl = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

test.before(async () => {
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('GET /api/health returns security headers and service metadata', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  assert.ok(res.status === 200 || res.status === 503);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  const body = (await res.json()) as { service: string; database: string };
  assert.equal(body.service, 'jahansaas-api');
  assert.ok(['connected', 'disconnected'].includes(body.database));
});

test('RBAC blocks unauthenticated access to /api/workspace/overview and /api/admin/overview', async () => {
  const wsRes = await fetch(`${baseUrl}/api/workspace/overview`);
  assert.equal(wsRes.status, 401);

  const adminRes = await fetch(`${baseUrl}/api/admin/overview`);
  assert.equal(adminRes.status, 401);
});

test('CSRF blocks cookie-protected mutations without X-CSRF-Token', async () => {
  const res = await fetch(`${baseUrl}/api/workspace/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Test' }),
  });
  assert.equal(res.status, 403);
});

test('Auth register -> login -> workspace CRUD -> admin RBAC denial -> contact inquiry', async () => {
  const uniqueEmail = `test_${Date.now()}@jahansaas-test.local`;
  const password = 'StrongPassword123!';

  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Test Owner',
      email: uniqueEmail,
      password,
      companyName: 'Test Pharmacy',
      vertical: 'PHARMACY',
    }),
  });
  assert.equal(regRes.status, 201);
  const regBody = (await regRes.json()) as {
    success: boolean;
    csrfToken: string;
    user: { role: string };
  };
  assert.equal(regBody.success, true);
  assert.equal(regBody.user.role, 'USER');

  const rawCookies = regRes.headers.getSetCookie();
  const cookieHeader = rawCookies.map((c) => c.split(';')[0]).join('; ');

  // User workspace should succeed
  const wsRes = await fetch(`${baseUrl}/api/workspace/overview`, {
    headers: { Cookie: cookieHeader },
  });
  assert.equal(wsRes.status, 200);

  // USER must be forbidden from /api/admin/overview
  const adminRes = await fetch(`${baseUrl}/api/admin/overview`, {
    headers: { Cookie: cookieHeader },
  });
  assert.equal(adminRes.status, 403);

  // Creating a workspace record requires CSRF token
  const createRecRes = await fetch(`${baseUrl}/api/workspace/records`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookieHeader,
      'X-CSRF-Token': regBody.csrfToken,
    },
    body: JSON.stringify({
      vertical: 'PHARMACY',
      title: 'Paracetamol 500mg',
      code: 'PRC-500',
      status: 'ACTIVE',
      metricLabel: 'Stock',
      metricValue: '800 Boxes',
    }),
  });
  assert.equal(createRecRes.status, 201);

  // Contact lead capture validates and saves
  const contactRes = await fetch(`${baseUrl}/api/contact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Lead Tester',
      email: 'lead@example.com',
      subject: 'Enterprise Quote',
      message: 'We would like a custom Enterprise Cloud deployment for 50 pharmacies.',
      vertical: 'PHARMACY',
    }),
  });
  assert.equal(contactRes.status, 201);
});
