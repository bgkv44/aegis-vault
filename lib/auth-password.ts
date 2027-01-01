import { hash, verify } from "@node-rs/argon2";

/**
 * Login-password hashing (never the vault master password).
 * OWASP Password Storage Cheat Sheet baseline: Argon2id, 19 MiB, t=2, p=1.
 */
export const LOGIN_PASSWORD_ARGON2 = {
  // @node-rs/argon2 defaults to Argon2id (the library's normative default).
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
} as const;

export async function hashLoginPassword(password: string): Promise<string> {
  return hash(password, LOGIN_PASSWORD_ARGON2);
}

export async function verifyLoginPassword(storedHash: string, password: string): Promise<boolean> {
  try {
    return await verify(storedHash, password);
  } catch {
    return false;
  }
}
