import { b64decode, b64encode } from './util.js';

// 迭代次数越高越安全，但会占用更多 Worker CPU。
// 免费计划 CPU 较紧时可下调到 20000；付费计划可上调到 100000。
const ITERATIONS = 50000;

const enc = new TextEncoder();

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(String(password), salt, ITERATIONS);
  return `pbkdf2$${ITERATIONS}$${b64encode(salt)}$${b64encode(hash)}`;
}

export async function verifyPassword(password, stored) {
  try {
    const [algo, iter, saltB64, hashB64] = String(stored || '').split('$');
    if (algo !== 'pbkdf2' || !saltB64 || !hashB64) return false;
    const expected = b64decode(hashB64);
    const actual = await derive(String(password), b64decode(saltB64), parseInt(iter, 10) || ITERATIONS);
    if (expected.length !== actual.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i += 1) diff |= expected[i] ^ actual[i];
    return diff === 0;
  } catch {
    return false;
  }
}
