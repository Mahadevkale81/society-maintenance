'use strict';
// Encryption for secrets that the app must be able to read back (the SMTP email password).
// Login passwords are NOT handled here: they are one-way salted scrypt hashes (auth.js).
//
// Format stored in the database:  enc:v1:<iv>:<auth tag>:<ciphertext>   (base64 parts)
// Algorithm: AES-256-GCM with a random 12-byte IV per value; the tag detects tampering.
// The 32-byte key is never stored in the database: it comes from SETTINGS_ENCRYPTION_KEY
// (Backend/.env, which is not committed). Without the key the stored value is unreadable.
const crypto = require('node:crypto');
const fs = require('node:fs');

const PREFIX = 'enc:v1:';
const KEY_ENV = 'SETTINGS_ENCRYPTION_KEY';

function parseKey(value) {
  const key = Buffer.from(String(value || '').trim(), 'base64');
  if (key.length !== 32) throw new Error(`${KEY_ENV} must be 32 random bytes in base64 (44 characters)`);
  return key;
}

function generateKey() {
  return crypto.randomBytes(32).toString('base64');
}

const isEncrypted = (stored) => typeof stored === 'string' && stored.startsWith(PREFIX);

function encryptSecret(plain, key) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return `${PREFIX}${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${data.toString('base64')}`;
}

// Returns the plain text, or null if the value cannot be decrypted (wrong key or tampered).
// A value without the prefix is a legacy plain-text value and is returned as is.
function decryptSecret(stored, key) {
  if (!stored) return '';
  if (!isEncrypted(stored)) return stored;
  try {
    const [iv, tag, data] = stored.slice(PREFIX.length).split(':').map((p) => Buffer.from(p, 'base64'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// Used by server.js: loads Backend/.env and makes sure it holds an encryption key,
// creating one on first start. Returns the key.
function loadOrCreateKey(envFile) {
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  if (!process.env[KEY_ENV]) {
    const value = generateKey();
    const existing = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
    const sep = existing && !existing.endsWith('\n') ? '\n' : '';
    fs.appendFileSync(envFile, `${sep}# Encrypts the email (SMTP) password stored in the database. Keep this file private and\n`
      + `# back it up together with the database: without this key the saved email password cannot be read.\n${KEY_ENV}=${value}\n`);
    process.env[KEY_ENV] = value;
    console.log(`Created a new ${KEY_ENV} in ${envFile}`);
  }
  return parseKey(process.env[KEY_ENV]);
}

module.exports = { encryptSecret, decryptSecret, isEncrypted, parseKey, generateKey, loadOrCreateKey, KEY_ENV };
