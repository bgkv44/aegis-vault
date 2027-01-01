import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { config } from "dotenv";

config({ path: ".env.test", override: true });

if (!process.env.BACKUP_ENCRYPTION_KEY_FILE) {
  const dir = path.join(tmpdir(), "aegis-vault-test-secrets");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyFile = path.join(dir, "backup_key");
  if (!existsSync(keyFile)) {
    // Fixed, non-production test key: 48 bytes encoded as base64.
    writeFileSync(keyFile, `${Buffer.alloc(48, 0x5a).toString("base64")}\n`, { mode: 0o600 });
  }
  process.env.BACKUP_ENCRYPTION_KEY_FILE = keyFile;
}
