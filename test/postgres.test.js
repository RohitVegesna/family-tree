import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { createAdminAuth } from '../admin-auth.js';
import { createServerWithStorage } from '../server.js';
import { postgresStorage } from '../storage.js';

test('PostgreSQL storage preserves tree, photos and authenticated sessions across server instances', async t => {
  const database = await PGlite.create();
  await database.exec(readFileSync(new URL('../postgres-schema.sql', import.meta.url), 'utf8'));
  const pool = {
    query: (...args) => database.query(...args),
    connect: async () => ({ query: (...args) => database.query(...args), release() {} }),
    end: async () => {}
  };
  const auth = createAdminAuth('testing-password');
  const storage = postgresStorage(null, pool);
  const server = createServerWithStorage(storage, auth, true);
  const otherServer = createServerWithStorage(storage, auth, true);
  await Promise.all([server, otherServer].map(instance => new Promise(resolve => instance.listen(0, '127.0.0.1', resolve))));
  t.after(async () => {
    await Promise.all([server, otherServer].map(instance => new Promise(resolve => instance.close(resolve))));
    await database.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const other = `http://127.0.0.1:${otherServer.address().port}`;
  assert.equal((await (await fetch(`${base}/api/session`)).json()).hosted, true);
  const crossOrigin = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://other.example' }, body: '{}' });
  assert.equal(crossOrigin.status, 403);
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'testing-password' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /;\s*Secure/i);
  const headers = { 'Content-Type': 'application/json', Cookie: cookie.split(';')[0] };
  const write = (path, method, body) => fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  assert.equal((await (await fetch(`${other}/api/session`, { headers })).json()).authenticated, true);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l7sAAAAASUVORK5CYII=', 'base64');
  const created = await write('/api/members', 'POST', { name: 'Parent', photo: `data:image/png;base64,${png.toString('base64')}` });
  assert.equal(created.status, 201);
  const parent = (await created.json()).id;
  const childResponse = await write('/api/members', 'POST', { name: 'Child', connection: { type: 'child', person_id: parent } });
  assert.equal(childResponse.status, 201);
  const child = (await childResponse.json()).id;
  const tree = await (await fetch(`${other}/api/tree`)).json();
  assert.equal(tree.members.length, 2);
  assert.equal(tree.relationships.length, 1);
  assert.equal(tree.members.find(person => person.id === parent).has_photo, 1);
  assert.deepEqual(Buffer.from(await (await fetch(`${other}/api/members/${parent}/photo`)).arrayBuffer()), png);
  assert.equal((await write('/api/relationships', 'POST', { type: 'parent', person1_id: child, person2_id: parent })).status, 400);
  assert.equal((await write(`/api/members/${parent}`, 'PUT', { name: 'Updated parent' })).status, 200);
  assert.equal((await write('/api/logout', 'POST', {})).status, 200);
  assert.equal((await (await fetch(`${other}/api/session`, { headers })).json()).authenticated, false);
  assert.equal((await write(`/api/members/${parent}`, 'DELETE')).status, 401);
});

test('production login throttling is shared and expires', async t => {
  const database = await PGlite.create();
  await database.exec(readFileSync(new URL('../postgres-schema.sql', import.meta.url), 'utf8'));
  const pool = {
    query: (...args) => database.query(...args),
    connect: async () => ({ query: (...args) => database.query(...args), release() {} }),
    end: async () => {}
  };
  const storage = postgresStorage(null, pool);
  const auth = createAdminAuth('testing-password');
  const server = createServerWithStorage(storage, auth, true);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await database.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = password => fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password }) });
  for (let i = 0; i < 5; i++) assert.equal((await login('wrong')).status, 401);
  assert.equal((await login('testing-password')).status, 429);
  await database.query('UPDATE login_attempts SET locked_until = $1 WHERE id = 1', [Date.now() - 1]);
  assert.equal((await login('testing-password')).status, 200);
});
