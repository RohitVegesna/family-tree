import { createAdminAuth } from '../admin-auth.js';
import { createServerWithStorage } from '../server.js';
import { postgresStorage } from '../storage.js';

let server;

export default function handler(req, res) {
  if (!server) {
    const { DATABASE_URL, FAMILY_ADMIN_PASSWORD } = process.env;
    if (!DATABASE_URL || !FAMILY_ADMIN_PASSWORD || FAMILY_ADMIN_PASSWORD.length < 12) {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: 'Production database or admin password is not configured.' }));
      return;
    }
    server = createServerWithStorage(postgresStorage(DATABASE_URL), createAdminAuth(FAMILY_ADMIN_PASSWORD), true);
  }
  return new Promise(resolve => {
    res.once('finish', resolve);
    res.once('close', resolve);
    server.emit('request', req, res);
  });
}
