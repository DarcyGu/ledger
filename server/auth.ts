import { SESSION_TTL_SECONDS } from '../edge-functions/_lib/sessionPolicy.ts';
import crypto from 'node:crypto';
import type { LedgerDatabase } from './db.ts';

export interface SessionPayload {
  userId: string;
  username: string;
}

const USERNAME_PATTERN = /^[a-zA-Z0-9_\-\u4e00-\u9fa5]{2,32}$/;

const SESSION_SECRET: Buffer = (() => {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  return crypto.randomBytes(32);
})();

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function validateCredentials(
  usernameRaw: unknown,
  passwordRaw: unknown,
): { ok: true; username: string; password: string } | { ok: false; error: string } {
  if (typeof usernameRaw !== 'string' || typeof passwordRaw !== 'string') {
    return { ok: false, error: '账号和密码格式无效' };
  }
  const username = usernameRaw.trim();
  if (!USERNAME_PATTERN.test(username)) {
    return {
      ok: false,
      error: '账号需为 2-32 位字母、数字、下划线、短横线或中文',
    };
  }
  if (passwordRaw.length < 6 || passwordRaw.length > 128) {
    return { ok: false, error: '密码长度需在 6 到 128 位之间' };
  }
  return { ok: true, username, password: passwordRaw };
}

export function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(`${salt}:${derivedKey.toString('hex')}`);
    });
  });
}

export function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const parts = storedHash.split(':');
    if (parts.length !== 2) return resolve(false);
    const [salt, expectedHex] = parts;
    if (!salt || !expectedHex) return resolve(false);

    const expectedBuf = Buffer.from(expectedHex, 'hex');
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) return reject(err);
      if (derivedKey.length !== expectedBuf.length) {
        return resolve(false);
      }
      resolve(crypto.timingSafeEqual(derivedKey, expectedBuf));
    });
  });
}

function signTokenId(tokenId: string): string {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(tokenId)
    .digest('base64url');
}

function hashTokenId(tokenId: string): string {
  return crypto.createHash('sha256').update(tokenId).digest('hex');
}

export function newSessionToken() {
  const tokenId = crypto.randomBytes(32).toString('base64url');
  return { token: `${tokenId}.${signTokenId(tokenId)}`, tokenHash: hashTokenId(tokenId) };
}

export async function createSession(
  db: LedgerDatabase,
  user: { id: string; username: string },
  verifiedHash?: string,
): Promise<string | null> {
  const { token, tokenHash } = newSessionToken();
  await db.createSession({
    tokenHash,
    userId: user.id,
    username: user.username,
    ttlSeconds: SESSION_TTL_SECONDS,
  });

  // SQL reads return a snapshot. A password change during scrypt might
  // already have revoked sessions before this newly inserted one existed.
  if (verifiedHash && (await db.findUserById(user.id))?.passwordHash !== verifiedHash) {
    await db.deleteSession(tokenHash);
    return null;
  }
  return token;
}

export async function verifySessionToken(
  db: LedgerDatabase,
  token: string,
): Promise<{ session: SessionPayload; tokenHash: string; expiresAt: Date } | null> {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;

  const tokenId = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  if (!tokenId || !providedSig) return null;

  const expectedSig = signTokenId(tokenId);
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }

  const tokenHash = hashTokenId(tokenId);
  const record = await db.findValidSession(tokenHash);
  if (!record) return null;

  return {
    expiresAt: record.expiresAt,
    session: {
      userId: record.userId,
      username: record.username,
    },
    tokenHash,
  };
}

export async function revokeSession(
  db: LedgerDatabase,
  tokenHash: string,
): Promise<void> {
  await db.deleteSession(tokenHash);
}
