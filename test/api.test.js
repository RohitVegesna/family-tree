import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server.js';
import { createAdminAuth } from '../admin-auth.js';

const testPassword = 'test-password';
const testAuth = createAdminAuth(testPassword);
const createTestApp = path => createApp(path, testAuth);
async function authenticatedFetch(base) {
  const response = await globalThis.fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: testPassword })
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  return (url, options = {}) => globalThis.fetch(url, { ...options, headers: { ...options.headers, Cookie: cookie } });
}

test('visitors can read but cannot modify data, and login and logout control writes', async t => {
  const server = createTestApp(':memory:');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/api/tree`)).status, 200);
  for (const [method, path] of [['POST', '/api/members'], ['PUT', '/api/members/1'], ['DELETE', '/api/members/1'], ['POST', '/api/relationships'], ['PUT', '/api/relationships/1'], ['DELETE', '/api/relationships/1']]) {
    assert.equal((await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'DELETE' ? undefined : '{}' })).status, 401);
  }
  const invalid = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'wrong' }) });
  assert.equal(invalid.status, 401);
  const signedFetch = await authenticatedFetch(base);
  assert.equal((await (await signedFetch(`${base}/api/session`)).json()).authenticated, true);
  assert.equal((await signedFetch(`${base}/api/members`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'New person' }) })).status, 201);
  assert.equal((await signedFetch(`${base}/api/logout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 200);
  assert.equal((await (await signedFetch(`${base}/api/session`)).json()).authenticated, false);
  assert.equal((await signedFetch(`${base}/api/members/1`, { method: 'DELETE' })).status, 401);
});

test('family data, relationships, and validation', async t => {
  const server = createTestApp(':memory:');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const fetch = await authenticatedFetch(base);
  async function api(path, method = 'GET', body) {
    const response = await fetch(base + path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  }
  const initial = await api('/api/tree');
  assert.equal(initial.data.members[0].name, 'Rohit Kumar Vegesna');
  const crossOrigin = await fetch(`${base}/api/members`, { method: 'POST', headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Unexpected' }) });
  assert.equal(crossOrigin.status, 403);
  const wrongContentType = await fetch(`${base}/api/members`, { method: 'POST', body: JSON.stringify({ name: 'Unexpected' }) });
  assert.equal(wrongContentType.status, 415);
  const rohit = initial.data.members[0].id;
  const mother = (await api('/api/members', 'POST', { name: 'Mother', gender: 'female', mothers_maiden_name: 'Example', birth_date: '1970-01-02' })).data.id;
  const father = (await api('/api/members', 'POST', { name: 'Father' })).data.id;
  const grandmother = (await api('/api/members', 'POST', { name: 'Grandmother' })).data.id;
  assert.equal((await api('/api/relationships', 'POST', { type: 'parent', person1_id: mother, person2_id: rohit })).status, 201);
  assert.equal((await api('/api/relationships', 'POST', { type: 'parent', person1_id: father, person2_id: rohit })).status, 201);
  assert.equal((await api('/api/relationships', 'POST', { type: 'parent', person1_id: grandmother, person2_id: mother })).status, 201);
  const marriage = await api('/api/relationships', 'POST', { type: 'marriage', person1_id: father, person2_id: mother, marriage_date: '1995-05-06' });
  assert.equal(marriage.status, 201);
  assert.equal((await api('/api/relationships', 'POST', { type: 'marriage', person1_id: mother, person2_id: father })).status, 409);
  assert.equal((await api('/api/relationships', 'POST', { type: 'parent', person1_id: rohit, person2_id: grandmother })).status, 400);
  assert.equal((await api('/api/relationships', 'POST', { type: 'parent', person1_id: rohit, person2_id: rohit })).status, 400);
  assert.equal((await api('/api/members', 'POST', { name: 'Invalid', birth_date: '2024-02-31' })).status, 400);
  assert.equal((await api('/api/members', 'POST', { name: 'Invalid', gender: 'invalid' })).status, 400);
  assert.equal((await api('/api/members', 'POST', { name: 'Invalid', vital_status: 'invalid' })).status, 400);
  assert.equal((await api('/api/members', 'POST', { name: 'Invalid', vital_status: true })).status, 400);
  assert.equal((await api('/api/members', 'POST', { name: 'Invalid', gender: 'male', mothers_maiden_name: 'Example' })).status, 400);
  assert.equal((await api(`/api/relationships/${marriage.data.id}`, 'PUT', { type: 'marriage', person1_id: mother, person2_id: father, marriage_date: '1996-06-07' })).status, 200);
  let tree = (await api('/api/tree')).data;
  assert.equal(tree.members.find(person => person.id === mother).mothers_maiden_name, 'Example');
  assert.equal(tree.members.find(person => person.id === mother).gender, 'female');
  assert.equal(tree.relationships.find(relation => relation.id === marriage.data.id).marriage_date, '1996-06-07');
  assert.equal((await api(`/api/members/${mother}`, 'DELETE')).status, 200);
  tree = (await api('/api/tree')).data;
  assert.equal(tree.members.length, 3);
  assert.equal(tree.relationships.length, 1);
  assert.equal(tree.relationships[0].person1_id, father);
});

test('upgrading existing members preserves maiden names while gender is unspecified or changed', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'family-tree-migration-'));
  const path = join(directory, 'family.sqlite');
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL, birth_date TEXT, location TEXT, mothers_maiden_name TEXT, updated_at TEXT NOT NULL);
    INSERT INTO members VALUES (1, 'Existing', NULL, NULL, 'Saved maiden', '2020-01-01');
    PRAGMA user_version = 1;
  `);
  db.close();
  const server = createTestApp(path);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const fetch = await authenticatedFetch(base);
  const getMember = async () => (await (await fetch(`${base}/api/tree`)).json()).members[0];
  const update = async body => fetch(`${base}/api/members/1`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let member = await getMember();
  assert.equal(member.gender, null);
  assert.equal(member.vital_status, null);
  assert.equal(member.mothers_maiden_name, 'Saved maiden');
  assert.equal((await update({ name: 'Existing', gender: 'male' })).status, 200);
  member = await getMember();
  assert.equal(member.gender, 'male');
  assert.equal(member.mothers_maiden_name, 'Saved maiden');
  assert.equal((await update({ name: 'Existing', gender: 'female', mothers_maiden_name: member.mothers_maiden_name })).status, 200);
  member = await getMember();
  assert.equal(member.gender, 'female');
  assert.equal(member.mothers_maiden_name, 'Saved maiden');
  assert.equal((await update({ name: 'Existing', gender: 'female', mothers_maiden_name: '' })).status, 200);
  assert.equal((await getMember()).mothers_maiden_name, null);

  assert.equal(member.contact_number, null);
  assert.equal((await update({ name: 'Existing', contact_number: ' +91 (987) 654-3210 ' })).status, 200);
  assert.equal((await update({ name: 'Existing' })).status, 200);
  assert.equal((await getMember()).contact_number, '+91 (987) 654-3210');
  for (const contact_number of ['call me', '---', '1'.repeat(31)]) {
    assert.equal((await update({ name: 'Existing', contact_number })).status, 400);
  }
  assert.equal((await update({ name: 'Existing', contact_number: '' })).status, 200);
  assert.equal((await getMember()).contact_number, null);

  const deceased = { name: 'Existing', birth_date: '1950-05-01', vital_status: 'deceased' };
  assert.equal((await update({ ...deceased, death_date: '2001-02-03', gothram: ' Kashyapa ' })).status, 200);
  assert.equal((await update(deceased)).status, 200);
  member = await getMember();
  assert.equal(member.death_date, '2001-02-03');
  assert.equal(member.gothram, 'Kashyapa');
  assert.equal((await update({ ...deceased, death_date: '1949-12-31' })).status, 400);
  assert.equal((await update({ ...deceased, death_date: '2001-02-30' })).status, 400);
  assert.equal((await update({ ...deceased, vital_status: 'alive', death_date: '2001-02-03' })).status, 400);
  assert.equal((await update({ name: 'Existing', vital_status: 'alive' })).status, 200);
  assert.equal((await getMember()).death_date, null);

  assert.equal((await update({ name: 'Existing', birth_order: '2' })).status, 200);
  assert.equal((await update({ name: 'Existing' })).status, 200);
  assert.equal((await getMember()).birth_order, 2);
  for (const birth_order of ['0', '1.5', '51']) {
    assert.equal((await update({ name: 'Existing', birth_order })).status, 400);
  }
  assert.equal((await update({ name: 'Existing', birth_order: '' })).status, 200);
  assert.equal((await getMember()).birth_order, null);

  const headers = { 'Content-Type': 'application/json' };
  const relative = await fetch(`${base}/api/members`, { method: 'POST', headers, body: JSON.stringify({ name: 'Adopted child', connection: { type: 'child', person_id: 1, adopted: true } }) });
  assert.equal(relative.status, 201);
  const getLink = async () => (await (await fetch(`${base}/api/tree`)).json()).relationships.at(-1);
  const link = await getLink();
  assert.equal(link.adopted, 1);
  const save = body => fetch(`${base}/api/relationships/${link.id}`, { method: 'PUT', headers, body: JSON.stringify({ type: 'parent', person1_id: link.person1_id, person2_id: link.person2_id, ...body }) });
  assert.equal((await save({})).status, 200);
  assert.equal((await getLink()).adopted, 1);
  assert.equal((await save({ adopted: 'yes' })).status, 400);
  assert.equal((await save({ type: 'marriage', adopted: true })).status, 400);
  assert.equal((await save({ adopted: false })).status, 200);
  assert.equal((await getLink()).adopted, 0);
});

test('member photos can be added, preserved, replaced and removed', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'family-tree-photo-'));
  const path = join(directory, 'family.sqlite');
  let server = createTestApp(path);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  });
  let base = `http://127.0.0.1:${server.address().port}`;
  let fetch = await authenticatedFetch(base);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l7sAAAAASUVORK5CYII=', 'base64');
  const photo = `data:image/png;base64,${png.toString('base64')}`;
  const send = (method, url, body) => fetch(base + url, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const created = await send('POST', '/api/members', { name: 'Photo person', photo });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  let tree = await (await fetch(`${base}/api/tree`)).json();
  let member = tree.members.find(person => person.id === id);
  assert.equal(member.has_photo, 1);
  assert.equal(Object.hasOwn(member, 'photo'), false);
  let response = await fetch(`${base}/api/members/${id}/photo`);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  assert.equal((await send('PUT', `/api/members/${id}`, { name: 'Renamed' })).status, 200);
  response = await fetch(`${base}/api/members/${id}/photo`);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  assert.equal((await send('PUT', `/api/members/${id}`, { name: 'Renamed', photo: `data:image/jpeg;base64,${jpeg.toString('base64')}` })).status, 200);
  await new Promise(resolve => server.close(resolve));
  server = createTestApp(path);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  fetch = await authenticatedFetch(base);
  response = await fetch(`${base}/api/members/${id}/photo`);
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpeg);
  assert.equal((await send('PUT', `/api/members/${id}`, { name: 'Renamed', photo: 'data:image/png;base64,Zm9v' })).status, 400);
  assert.equal((await send('PUT', `/api/members/${id}`, { name: 'Renamed', photo: `data:image/png;base64,${Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64')}` })).status, 413);
  response = await fetch(`${base}/api/members/${id}/photo`);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpeg);
  assert.equal((await send('PUT', `/api/members/${id}`, { name: 'Renamed', photo: null })).status, 200);
  assert.equal((await fetch(`${base}/api/members/${id}/photo`)).status, 404);
  tree = await (await fetch(`${base}/api/tree`)).json();
  member = tree.members.find(person => person.id === id);
  assert.equal(member.has_photo, 0);
});

test('adding a relative creates the requested connection atomically', async t => {
  const server = createTestApp(':memory:');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const fetch = await authenticatedFetch(base);
  const post = async body => {
    const response = await fetch(`${base}/api/members`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  const root = (await (await fetch(`${base}/api/tree`)).json()).members[0].id;
  const parent = await post({ name: 'Parent', connection: { type: 'parent', person_id: root } });
  const spouse = await post({ name: 'Spouse', connection: { type: 'marriage', person_id: root, marriage_date: '2020-03-04' } });
  const child = await post({ name: 'Child', connection: { type: 'child', person_id: root, second_parent_id: spouse.data.id } });
  assert.equal(parent.status, 201);
  assert.equal(child.status, 201);
  assert.equal(spouse.status, 201);
  assert.equal((await post({ name: 'Not saved', connection: { type: 'child', person_id: 9999 } })).status, 400);
  assert.equal((await post({ name: 'Also not saved', connection: { type: 'marriage', person_id: root, marriage_date: 'not-a-date' } })).status, 400);
  assert.equal((await post({ name: 'Invalid parent', connection: { type: 'child', person_id: root, second_parent_id: 9999 } })).status, 400);
  assert.equal((await post({ name: 'Duplicate parent', connection: { type: 'child', person_id: root, second_parent_id: root } })).status, 400);
  assert.equal((await post({ name: 'Invalid type', connection: { type: 'marriage', person_id: root, second_parent_id: spouse.data.id } })).status, 400);
  const tree = await (await fetch(`${base}/api/tree`)).json();
  assert.equal(tree.members.length, 4);
  assert.ok(tree.relationships.some(r => r.type === 'parent' && r.person1_id === parent.data.id && r.person2_id === root));
  assert.ok(tree.relationships.some(r => r.type === 'parent' && r.person1_id === root && r.person2_id === child.data.id));
  assert.ok(tree.relationships.some(r => r.type === 'parent' && r.person1_id === spouse.data.id && r.person2_id === child.data.id));
  assert.equal(tree.relationships.length, 4);
  assert.ok(tree.relationships.some(r => r.type === 'marriage' && r.person1_id === root && r.person2_id === spouse.data.id && r.marriage_date === '2020-03-04'));
});

test('data persists across restarts without recreating a deleted seed', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'family-tree-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'family.sqlite');
  let server = createTestApp(path);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let base = `http://127.0.0.1:${server.address().port}`;
  let fetch = await authenticatedFetch(base);
  let tree = await (await fetch(`${base}/api/tree`)).json();
  await fetch(`${base}/api/members/${tree.members[0].id}`, { method: 'DELETE' });
  await fetch(`${base}/api/members`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Persisted person', vital_status: 'deceased' }) });
  await new Promise(resolve => server.close(resolve));
  server = createTestApp(path);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  fetch = await authenticatedFetch(base);
  tree = await (await fetch(`${base}/api/tree`)).json();
  assert.deepEqual(tree.members.map(member => member.name), ['Persisted person']);
  assert.equal(tree.members[0].vital_status, 'deceased');
  await fetch(`${base}/api/members/${tree.members[0].id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Persisted person' }) });
  tree = await (await fetch(`${base}/api/tree`)).json();
  assert.equal(tree.members[0].vital_status, 'deceased');
  await fetch(`${base}/api/members/${tree.members[0].id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Persisted person', vital_status: 'alive' }) });
  tree = await (await fetch(`${base}/api/tree`)).json();
  assert.equal(tree.members[0].vital_status, 'alive');
  await fetch(`${base}/api/members/${tree.members[0].id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Persisted person', vital_status: '' }) });
  tree = await (await fetch(`${base}/api/tree`)).json();
  assert.equal(tree.members[0].vital_status, null);
  await fetch(`${base}/api/members/${tree.members[0].id}`, { method: 'DELETE' });
  await new Promise(resolve => server.close(resolve));
  server = createTestApp(path);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  fetch = await authenticatedFetch(base);
  tree = await (await fetch(`${base}/api/tree`)).json();
  assert.equal(tree.members.length, 0);
  await new Promise(resolve => server.close(resolve));
});
