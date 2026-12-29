import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { loadAdminAuth, verifyAdminPassword } from './admin-auth.js';
import { sqliteStorage } from './storage.js';

const root = dirname(fileURLToPath(import.meta.url));
const today = () => new Date().toISOString();

export function createApp(databasePath = join(root, 'data', 'family.sqlite'), adminAuth = loadAdminAuth(join(root, 'data', 'admin-auth.json'))) {
  if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true });
  const db = new DatabaseSync(databasePath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS members (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      birth_date TEXT,
      location TEXT,
      mothers_maiden_name TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS relationships (
      id INTEGER PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('parent', 'marriage')),
      person1_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      person2_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      marriage_date TEXT,
      CHECK (person1_id != person2_id),
      UNIQUE (type, person1_id, person2_id)
    );
  `);
  if (db.prepare('PRAGMA user_version').get().user_version === 0) {
    if (!db.prepare('SELECT 1 FROM members LIMIT 1').get()) {
      db.prepare('INSERT INTO members (name, updated_at) VALUES (?, ?)').run('Rohit Kumar Vegesna', today());
    }
    db.exec('PRAGMA user_version = 1');
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 1) {
    db.exec(`
      BEGIN;
      ALTER TABLE members ADD COLUMN gender TEXT CHECK (gender IN ('female', 'male', 'other'));
      PRAGMA user_version = 2;
      COMMIT;
    `);
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 2) {
    db.exec(`
      BEGIN;
      ALTER TABLE members ADD COLUMN vital_status TEXT CHECK (vital_status IN ('alive', 'deceased'));
      PRAGMA user_version = 3;
      COMMIT;
    `);
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 3) {
    db.exec(`
      BEGIN;
      ALTER TABLE members ADD COLUMN photo BLOB;
      ALTER TABLE members ADD COLUMN photo_type TEXT;
      PRAGMA user_version = 4;
      COMMIT;
    `);
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 4) {
    db.exec(`
      BEGIN;
      ALTER TABLE members ADD COLUMN contact_number TEXT;
      PRAGMA user_version = 5;
      COMMIT;
    `);
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 5) {
    db.exec(`
      BEGIN;
      ALTER TABLE members ADD COLUMN death_date TEXT;
      ALTER TABLE members ADD COLUMN gothram TEXT;
      PRAGMA user_version = 6;
      COMMIT;
    `);
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 6) {
    db.exec(`
      BEGIN;
      ALTER TABLE members ADD COLUMN birth_order INTEGER;
      PRAGMA user_version = 7;
      COMMIT;
    `);
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 7) {
    db.exec(`
      BEGIN;
      ALTER TABLE relationships ADD COLUMN adopted INTEGER NOT NULL DEFAULT 0;
      PRAGMA user_version = 8;
      COMMIT;
    `);
  }
  return createServerWithStorage(sqliteStorage(db), adminAuth);
}

export function createServerWithStorage(db, adminAuth, production = false) {
  const listMembers = () => db.all(`
    SELECT id, name, birth_date, location, mothers_maiden_name,     updated_at,     gender, vital_status,     contact_number, death_date, gothram, birth_order,
      CASE WHEN photo IS NOT NULL THEN 1 ELSE 0 END AS has_photo
    FROM members ORDER BY LOWER(name), id
  `);
  const listRelationships = () => db.all('SELECT * FROM relationships ORDER BY id');
  const memberExists = async (storage, id) => Boolean(await storage.get('SELECT 1 FROM members WHERE id = ?', id));
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const validDate = value => {
    if (!value) return true;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
  };
  const fail = (status, message) => Object.assign(new Error(message), { status });
  const maxPhotoBytes = 2 * 1024 * 1024;
  const validatePhoto = value => {
    if (value === null) return { data: null, type: null };
    if (typeof value !== 'string') throw fail(400, 'Choose a JPEG, PNG, or WebP photo.');
    const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    if (!match) throw fail(400, 'Choose a JPEG, PNG, or WebP photo.');
    const data = Buffer.from(match[2], 'base64');
    if (data.length > maxPhotoBytes) throw fail(413, 'Photo must be 2 MB or smaller.');
    const valid = data.toString('base64') === match[2] && (
      (match[1] === 'image/jpeg' && data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) ||
      (match[1] === 'image/png' && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ||
      (match[1] === 'image/webp' && data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP')
    );
    if (!valid) throw fail(400, 'The photo does not match its image format.');
    return { data, type: match[1] };
  };
  const positiveId = value => Number.isSafeInteger(value) && value > 0;
  const sessions = new Map();
  const sessionLifetime = 8 * 60 * 60 * 1000;
  const sessionToken = req => (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith('family_session='))?.slice('family_session='.length);
  const tokenHash = token => createHash('sha256').update(token).digest('hex');
  const authenticated = async req => {
    const token = sessionToken(req);
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return false;
    if (production) return Boolean(await db.get('SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?', tokenHash(token), Date.now()));
    const expiry = sessions.get(token);
    if (!expiry) return false;
    if (expiry <= Date.now()) { sessions.delete(token); return false; }
    return true;
  };
  const readJson = async (req, limit) => {
    let parsedBody;
    try { parsedBody = req.body; } catch { throw fail(400, 'Invalid JSON.'); }
    if (parsedBody !== undefined) {
      const body = parsedBody;
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, 'Invalid request.');
      if (Buffer.byteLength(JSON.stringify(body)) > limit) throw fail(413, 'Request is too large.');
      return body;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw fail(413, 'Request is too large.');
      chunks.push(chunk);
    }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw fail(400, 'Invalid JSON.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, 'Invalid request.');
    return body;
  };
  const validateMember = async (storage, body, existingId) => {
    const name = clean(body.name);
    const birthDate = clean(body.birth_date);
    const gender = clean(body.gender);
    if (body.vital_status != null && typeof body.vital_status !== 'string') throw fail(400, 'Choose a valid life status.');
    const status = clean(body.vital_status);
    if (!name || name.length > 150) throw fail(400, 'Enter a name of up to 150 characters.');
    if (!validDate(birthDate)) throw fail(400, 'Enter a valid date of birth.');
    if (gender && !['female', 'male', 'other'].includes(gender)) throw fail(400, 'Choose a valid gender.');
    if (status && !['alive', 'deceased'].includes(status)) throw fail(400, 'Choose a valid life status.');
    const location = clean(body.location);
    const maiden = clean(body.mothers_maiden_name);
    if (location.length > 150 || maiden.length > 150) throw fail(400, 'Fields must be 150 characters or fewer.');
    if (gender !== 'female' && maiden) throw fail(400, "Mother's maiden name is only available for female members.");
    const contact = clean(body.contact_number);
    if (contact && !/^(?=.*\d)[\d+() .-]{1,30}$/.test(contact)) throw fail(400, 'Enter a valid contact number of up to 30 characters.');
    const deathDate = clean(body.death_date);
    if (!validDate(deathDate)) throw fail(400, 'Enter a valid date of death.');
    const gothram = clean(body.gothram);
    if (gothram.length > 150) throw fail(400, 'Fields must be 150 characters or fewer.');
    const birthOrder = String(body.birth_order ?? '').trim();
    if (birthOrder && !/^([1-9]|[1-4]\d|50)$/.test(birthOrder)) throw fail(400, 'Birth order must be a whole number from 1 to 50.');
    const existing = existingId ? await storage.get('SELECT mothers_maiden_name, vital_status, contact_number, death_date, gothram, birth_order, photo, photo_type FROM members WHERE id = ?', existingId) : null;
    const savedBirthOrder = body.birth_order === undefined ? existing?.birth_order ?? null : Number(birthOrder) || null;
    const savedContact = body.contact_number === undefined ? existing?.contact_number ?? null : contact || null;
    const savedMaiden = gender === 'female' ? maiden || null : existing?.mothers_maiden_name ?? null;
    const savedStatus = body.vital_status === undefined ? existing?.vital_status ?? null : status || null;
    const photo = body.photo === undefined ? { data: existing?.photo ?? null, type: existing?.photo_type ?? null } : validatePhoto(body.photo);
    if (deathDate && savedStatus !== 'deceased') throw fail(400, 'A date of death can only be added for deceased members.');
    const savedDeathDate = savedStatus !== 'deceased' ? null : body.death_date === undefined ? existing?.death_date ?? null : deathDate || null;
    if (birthDate && savedDeathDate && savedDeathDate < birthDate) throw fail(400, 'The date of death cannot be before the date of birth.');
    const savedGothram = body.gothram === undefined ? existing?.gothram ?? null : gothram || null;
    return [name, birthDate || null, location || null, gender || null, savedMaiden, savedStatus, savedContact, savedDeathDate, savedGothram, savedBirthOrder, photo.data, photo.type];
  };
  const validateRelationship = async (storage, body, existingId = null) => {
    let { type, person1_id: first, person2_id: second } = body;
    const date = clean(body.marriage_date);
    if (!['parent', 'marriage'].includes(type)) throw fail(400, 'Choose a valid relationship.');
    if (!positiveId(first) || !positiveId(second) || first === second || !await memberExists(storage, first) || !await memberExists(storage, second)) {
      throw fail(400, 'Choose two different existing family members.');
    }
    if (type !== 'marriage' && date) throw fail(400, 'Marriage dates can only be added to marriages.');
    if (!validDate(date)) throw fail(400, 'Enter a valid marriage date.');
    if (body.adopted !== undefined && typeof body.adopted !== 'boolean') throw fail(400, 'Choose whether the child is adopted.');
    if (type !== 'parent' && body.adopted) throw fail(400, 'Only a parent and child connection can be marked as adopted.');
    let adopted = body.adopted;
    if (adopted === undefined && existingId) adopted = (await storage.get('SELECT adopted FROM relationships WHERE id = ?', existingId))?.adopted;
    if (type === 'marriage' && first > second) [first, second] = [second, first];
    if (await storage.get('SELECT 1 FROM relationships WHERE type = ? AND person1_id = ? AND person2_id = ? AND id != ?', type, first, second, existingId || 0)) {
      throw fail(409, 'This relationship already exists.');
    }
    if (type === 'parent') {
      const cycle = await storage.get(`
        WITH RECURSIVE descendants(id) AS (
          SELECT person2_id FROM relationships WHERE type = 'parent' AND person1_id = ? AND id != ?
          UNION
          SELECT r.person2_id FROM relationships r JOIN descendants d ON r.person1_id = d.id
          WHERE r.type = 'parent' AND r.id != ?
        ) SELECT 1 FROM descendants WHERE id = ?
      `, second, existingId || 0, existingId || 0, first);
      if (cycle) throw fail(400, 'This parent relationship would create an ancestry cycle.');
    }
    return [type, first, second, type === 'marriage' ? date || null : null, type === 'parent' && adopted ? 1 : 0];
  };
  const assets = {
    '/': ['public/index.html', 'text/html; charset=utf-8'],
    '/styles.css': ['public/styles.css', 'text/css; charset=utf-8'],
    '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
    '/graph-node.js': ['public/graph-node.js', 'text/javascript; charset=utf-8'],
    '/layout.js': ['public/layout.js', 'text/javascript; charset=utf-8'],
    '/family-view.js': ['public/family-view.js', 'text/javascript; charset=utf-8'],
    '/vis-network.min.js': ['node_modules/vis-network/standalone/umd/vis-network.min.js', 'text/javascript; charset=utf-8']
  };

  const server = createServer(async (req, res) => {
    const respond = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && assets[url.pathname]) {
        const [file, type] = assets[url.pathname];
        res.writeHead(200, { 'Content-Type': type });
        res.end(readFileSync(join(root, file)));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/session') {
        respond(200, { authenticated: await authenticated(req), hosted: production });
        return;
      }
      if (req.method === 'POST' && ['/api/login', '/api/logout'].includes(url.pathname)) {
        if (req.headers.origin && req.headers.origin !== `${production ? 'https' : 'http'}://${req.headers.host}`) throw fail(403, 'Requests must originate from this app.');
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw fail(415, 'Requests must use application/json.');
        const body = await readJson(req, 16384);
        if (url.pathname === '/api/login') {
          if (!adminAuth) throw fail(503, 'Admin login is not configured. Run the local admin setup first.');
          if (typeof body.username !== 'string' || typeof body.password !== 'string' || body.password.length > 1024) throw fail(401, 'Incorrect username or password.');
          let valid;
          if (production) {
            valid = await db.transaction(async storage => {
              const now = Date.now();
              const attempt = await storage.get('SELECT failures, locked_until FROM login_attempts WHERE id = 1');
              if (attempt && Number(attempt.locked_until) > now) return null;
              const ok = body.username === 'admin' && verifyAdminPassword(adminAuth, body.password);
              const failures = ok ? 0 : (attempt && Number(attempt.locked_until) === 0 ? attempt.failures : 0) + 1;
              const lockedUntil = failures >= 5 ? now + 600000 : 0;
              await storage.run('INSERT INTO login_attempts (id, failures, locked_until) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET failures = EXCLUDED.failures, locked_until = EXCLUDED.locked_until', failures, lockedUntil);
              return ok;
            });
            if (valid === null) throw fail(429, 'Too many attempts. Try again later.');
          } else valid = body.username === 'admin' && verifyAdminPassword(adminAuth, body.password);
          if (!valid) throw fail(401, 'Incorrect username or password.');
          const previousToken = sessionToken(req);
          const token = randomBytes(32).toString('hex');
          const now = Date.now();
          if (production) {
            await db.run('DELETE FROM sessions WHERE expires_at <= ?', now);
            if (previousToken && /^[a-f0-9]{64}$/.test(previousToken)) await db.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash(previousToken));
            await db.run('INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)', tokenHash(token), now + sessionLifetime);
          } else {
            if (previousToken) sessions.delete(previousToken);
            for (const [key, expiry] of sessions) if (expiry <= now) sessions.delete(key);
            sessions.set(token, now + sessionLifetime);
          }
          res.setHeader('Set-Cookie', `family_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${sessionLifetime / 1000}${production ? '; Secure' : ''}`);
        } else {
          const token = sessionToken(req);
          if (production && token && /^[a-f0-9]{64}$/.test(token)) await db.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash(token));
          else sessions.delete(token);
          res.setHeader('Set-Cookie', `family_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${production ? '; Secure' : ''}`);
        }
        respond(200, { ok: true });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/tree') {
        respond(200, { members: await listMembers(), relationships: await listRelationships() });
        return;
      }
      const photoMatch = url.pathname.match(/^\/api\/members\/(\d+)\/photo$/);
      if (req.method === 'GET' && photoMatch) {
        const photoId = Number(photoMatch[1]);
        if (!positiveId(photoId)) throw fail(404, 'Photo not found.');
        const photo = await db.get('SELECT photo, photo_type FROM members WHERE id = ?', photoId);
        if (!photo?.photo) throw fail(404, 'Photo not found.');
        res.writeHead(200, { 'Content-Type': photo.photo_type, 'Content-Length': photo.photo.byteLength, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        res.end(photo.photo);
        return;
      }
      const match = url.pathname.match(/^\/api\/(members|relationships)(?:\/(\d+))?$/);
      if (!match || !['POST', 'PUT', 'DELETE'].includes(req.method)) throw fail(404, 'Not found.');
      if (req.headers.origin && req.headers.origin !== `${production ? 'https' : 'http'}://${req.headers.host}`) throw fail(403, 'Requests must originate from this app.');
      if (!await authenticated(req)) throw fail(401, 'Sign in to make changes.');
      if (req.method !== 'DELETE' && !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
        throw fail(415, 'Requests must use application/json.');
      }
      const [, resource, rawId] = match;
      const id = rawId ? Number(rawId) : null;
      if ((req.method === 'POST' && id) || (req.method !== 'POST' && !positiveId(id))) throw fail(404, 'Not found.');
      const table = resource === 'members' ? 'members' : 'relationships';
      const maxBodyBytes = resource === 'members' ? Math.ceil(maxPhotoBytes / 3) * 4 + 16384 : 16384;
      const body = req.method === 'DELETE' ? null : await readJson(req, maxBodyBytes);
      const savedId = await db.transaction(async storage => {
        if (id && !await storage.get(`SELECT 1 FROM ${table} WHERE id = ?`, id)) throw fail(404, 'Record not found.');
        if (req.method === 'DELETE') {
          await storage.run(`DELETE FROM ${table} WHERE id = ?`, id);
          return id;
        }
        let savedId = id;
        if (resource === 'members') {
          const values = [...await validateMember(storage, body, id), today()];
          if (id && body.connection !== undefined) throw fail(400, 'A connection can only be included when adding a member.');
          if (id) await storage.run('UPDATE members SET name = ?, birth_date = ?, location = ?, gender = ?, mothers_maiden_name = ?, vital_status = ?, contact_number = ?, death_date = ?, gothram = ?, birth_order = ?, photo = ?, photo_type = ?, updated_at = ? WHERE id = ?', ...values, id);
          else {
            savedId = Number((await storage.get('INSERT INTO members (name, birth_date, location, gender, mothers_maiden_name, vital_status, contact_number, death_date, gothram, birth_order, photo, photo_type, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id', ...values)).id);
            if (body.connection !== undefined) {
              const connection = body.connection;
              if (!connection || typeof connection !== 'object' || !['parent', 'child', 'marriage'].includes(connection.type)) {
                throw fail(400, 'Choose a valid connection.');
              }
              const relation = await validateRelationship(storage, {
                type: connection.type === 'marriage' ? 'marriage' : 'parent',
                person1_id: connection.type === 'parent' ? savedId : connection.person_id,
                person2_id: connection.type === 'parent' ? connection.person_id : savedId,
                marriage_date: connection.marriage_date,
                adopted: connection.adopted
              });
              await storage.run('INSERT INTO relationships (type, person1_id, person2_id, marriage_date, adopted) VALUES (?, ?, ?, ?, ?)', ...relation);
              if (connection.second_parent_id !== undefined) {
                if (connection.type !== 'child' || connection.second_parent_id === connection.person_id) {
                  throw fail(400, 'Choose a different second parent for the child.');
                }
                const secondParent = await validateRelationship(storage, {
                  type: 'parent',
                  person1_id: connection.second_parent_id,
                  person2_id: savedId,
                  adopted: connection.adopted
                });
                await storage.run('INSERT INTO relationships (type, person1_id, person2_id, marriage_date, adopted) VALUES (?, ?, ?, ?, ?)', ...secondParent);
              }
            }
          }
        } else {
          const values = await validateRelationship(storage, body, id);
          if (id) await storage.run('UPDATE relationships SET type = ?, person1_id = ?, person2_id = ?, marriage_date = ?, adopted = ? WHERE id = ?', ...values, id);
          else savedId = Number((await storage.get('INSERT INTO relationships (type, person1_id, person2_id, marriage_date, adopted) VALUES (?, ?, ?, ?, ?) RETURNING id', ...values)).id);
        }
        return savedId;
      });
      respond(id ? 200 : 201, { ok: true, id: savedId });
    } catch (error) {
      if (!error.status) console.error(error);
      if (!res.headersSent) respond(error.status || 500, { error: error.status ? error.message : 'Something went wrong on the server.' });
      else res.destroy();
    }
  });
  server.on('close', () => { void db.close(); });
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT || 3000);
  const server = createApp();
  if (!loadAdminAuth(join(root, 'data', 'admin-auth.json'))) console.warn('Admin login is not configured. Run npm run setup-admin to enable editing.');
  server.listen(port, '127.0.0.1', () => console.log(`Family tree is running at http://localhost:${port}`));
}
