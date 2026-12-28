import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdminAuth } from './admin-auth.js';

const password = process.env.FAMILY_ADMIN_PASSWORD;
if (!password) throw new Error('Set FAMILY_ADMIN_PASSWORD before running admin setup.');
const path = join(dirname(fileURLToPath(import.meta.url)), 'data', 'admin-auth.json');
mkdirSync(dirname(path), { recursive: true });
writeFileSync(path, JSON.stringify(createAdminAuth(password)), { flag: 'wx', mode: 0o600 });
console.log('Admin login configured. Restart the server to apply it.');
