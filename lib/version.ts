import pkg from "../package.json";

export const APP_VERSION: string = typeof pkg.version === "string" && pkg.version ? pkg.version : "1.0.0";

export const DEFAULT_UPDATE_REPO = "bgkv44/aegis-vault";

export function updateRepo(): string {
  const value = process.env.AEGIS_UPDATE_REPO?.trim();
  return value && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value) ? value : DEFAULT_UPDATE_REPO;
}
