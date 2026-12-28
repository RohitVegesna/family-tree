import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function createAdminAuth(password) {
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: scryptSync(password, salt, 32).toString('hex') };
}

export function loadAdminAuth(path) {
  let contents;
  try { contents = readFileSync(path, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const auth = JSON.parse(contents);
  if (!/^[0-9a-f]{32}$/.test(auth.salt) || !/^[0-9a-f]{64}$/.test(auth.hash)) {
    throw new Error('Invalid admin authentication configuration.');
  }
  return auth;
}

export function verifyAdminPassword(auth, password) {
  const actual = scryptSync(password, auth.salt, 32);
  return timingSafeEqual(actual, Buffer.from(auth.hash, 'hex'));
}
