import { WORDLIST } from "@/lib/crypto/wordlist";

export const PASSWORD_CLASSES = {
  lowercase: "abcdefghijklmnopqrstuvwxyz",
  uppercase: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  symbols: "!@#$%^&*()-_=+[]{};:,.?",
} as const;

export type PasswordClass = keyof typeof PASSWORD_CLASSES;

const AMBIGUOUS_CHARS = new Set(["I", "l", "1", "O", "0", "o"]);

export type PasswordOptions = {
  length: number;
  lowercase: boolean;
  uppercase: boolean;
  digits: boolean;
  symbols: boolean;
  excludeAmbiguous: boolean;
};

export const DEFAULT_PASSWORD_OPTIONS: PasswordOptions = {
  length: 20,
  lowercase: true,
  uppercase: true,
  digits: true,
  symbols: true,
  excludeAmbiguous: true,
};

export type PassphraseOptions = {
  wordCount: number;
  separator: string;
  capitalize: boolean;
  includeNumber: boolean;
};

export const DEFAULT_PASSPHRASE_OPTIONS: PassphraseOptions = {
  wordCount: 6,
  separator: "-",
  capitalize: true,
  includeNumber: true,
};

/** Uniform random integer in [0, maxExclusive) using rejection sampling. */
export function randomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0 || maxExclusive > 0x100000000) {
    throw new RangeError("Invalid random range");
  }
  if (maxExclusive === 1) return 0;
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    const value = buffer[0] ?? 0;
    if (value < limit) return value % maxExclusive;
  }
}

function classifyPassword(password: string): string[] {
  const observed: string[] = [];
  if (/[a-z]/.test(password)) observed.push("abcdefghijklmnopqrstuvwxyz");
  if (/[A-Z]/.test(password)) observed.push("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  if (/[0-9]/.test(password)) observed.push("0123456789");
  if (/[^a-zA-Z0-9]/.test(password)) observed.push("!@#$%^&*()-_=+[]{};:,.?<>/|~`'\"\\ ");
  return observed;
}

/** Rough estimate for the UI strength meter. Not used for any security decision. */
export function estimatePasswordEntropy(password: string): number {
  if (!password) return 0;
  const pools = classifyPassword(password);
  const poolSize = pools.reduce((sum, pool) => sum + pool.length, 0);
  if (poolSize === 0) return 0;
  let entropy = password.length * Math.log2(poolSize);
  const uniqueChars = new Set(password).size;
  if (uniqueChars <= 2) entropy = Math.min(entropy, 8);
  else if (uniqueChars < password.length / 2) entropy *= 0.7;
  return Math.round(entropy);
}

export type StrengthLevel = "weak" | "fair" | "good" | "strong";

export function strengthFromEntropy(entropyBits: number): {
  level: StrengthLevel;
  label: string;
  score: number;
} {
  if (entropyBits < 40) return { level: "weak", label: "Слабый", score: 1 };
  if (entropyBits < 60) return { level: "fair", label: "Средний", score: 2 };
  if (entropyBits < 80) return { level: "good", label: "Хороший", score: 3 };
  return { level: "strong", label: "Надёжный", score: 4 };
}

export function generatePassword(options: PasswordOptions): string {
  const length = Math.trunc(options.length);
  if (!Number.isFinite(length) || length < 8 || length > 128) {
    throw new RangeError("Password length must be between 8 and 128");
  }
  const selected = (Object.keys(PASSWORD_CLASSES) as PasswordClass[]).filter((key) => options[key]);
  if (selected.length === 0) {
    throw new Error("Select at least one character set");
  }
  const pools = selected.map((key) => {
    const chars = [...PASSWORD_CLASSES[key]].filter(
      (char) => !options.excludeAmbiguous || !AMBIGUOUS_CHARS.has(char),
    );
    return chars;
  });
  if (length < pools.length) {
    throw new RangeError("Password length is too short for the selected character sets");
  }
  const all = pools.flat();
  const result: string[] = [];
  // Guarantee at least one character from every selected class.
  for (const pool of pools) {
    result.push(pool[randomInt(pool.length)] ?? pool[0]!);
  }
  while (result.length < length) {
    result.push(all[randomInt(all.length)] ?? all[0]!);
  }
  // Secure Fisher–Yates shuffle.
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    const temp = result[i]!;
    result[i] = result[j]!;
    result[j] = temp;
  }
  return result.join("");
}

export function estimatePasswordOptionsEntropy(options: PasswordOptions): number {
  const selected = (Object.keys(PASSWORD_CLASSES) as PasswordClass[]).filter((key) => options[key]);
  const poolSize = selected.reduce((sum, key) => {
    const chars = [...PASSWORD_CLASSES[key]].filter(
      (char) => !options.excludeAmbiguous || !AMBIGUOUS_CHARS.has(char),
    );
    return sum + chars.length;
  }, 0);
  if (poolSize === 0 || options.length <= 0) return 0;
  return Math.round(options.length * Math.log2(poolSize));
}

export function generatePassphrase(options: PassphraseOptions): string {
  const wordCount = Math.trunc(options.wordCount);
  if (!Number.isFinite(wordCount) || wordCount < 3 || wordCount > 12) {
    throw new RangeError("Word count must be between 3 and 12");
  }
  const separator = options.separator.slice(0, 3) || "-";
  const chosen: string[] = [];
  const used = new Set<number>();
  while (chosen.length < wordCount) {
    const index = randomInt(WORDLIST.length);
    if (used.has(index)) continue;
    used.add(index);
    let word = WORDLIST[index] ?? "vault";
    if (options.capitalize) word = word.charAt(0).toUpperCase() + word.slice(1);
    chosen.push(word);
  }
  if (options.includeNumber) {
    const position = randomInt(chosen.length);
    chosen[position] = `${chosen[position]}${randomInt(10)}`;
  }
  return chosen.join(separator);
}

export function estimatePassphraseEntropy(options: PassphraseOptions): number {
  const base = Math.max(0, Math.trunc(options.wordCount)) * Math.log2(WORDLIST.length);
  return Math.round(base + (options.includeNumber ? 3 : 0));
}
