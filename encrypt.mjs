import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { decryptJson, encryptJson } from './crypto.js';

if (process.argv.includes('--test')) {
  const sample = { name: 'Nguyễn Văn A', children: [{ name: 'B', birthDate: '1990-01-02' }] };
  const enc = await encryptJson(sample, 'test-pass-123');
  assert.deepEqual(await decryptJson(enc, 'test-pass-123'), sample);
  await assert.rejects(() => decryptJson(enc, 'wrong-pass'));
  const tampered = { ...enc, data: `${enc.data.slice(0, -4)}AAAA` };
  await assert.rejects(() => decryptJson(tampered, 'test-pass-123'));
  console.log('crypto self-test passed');
  process.exit(0);
}

const passphrase = process.env.FAMILY_PASS || process.argv[2];
if (!passphrase) {
  console.error('Usage: node encrypt.mjs <passphrase>  (or set FAMILY_PASS)');
  process.exit(1);
}

const raw = JSON.parse(await readFile('family.json', 'utf8'));
if (!raw || typeof raw.name !== 'string' || !Array.isArray(raw.children)) {
  throw new Error('Invalid family.json format');
}

const encrypted = await encryptJson(raw, passphrase);
assert.deepEqual(await decryptJson(encrypted, passphrase), raw);
await writeFile('family.enc.json', `${JSON.stringify(encrypted, null, 2)}\n`, 'utf8');
console.log('Wrote and verified family.enc.json');
