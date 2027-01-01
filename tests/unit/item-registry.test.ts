import { describe, expect, it } from "vitest";
import { dataAad } from "@/lib/crypto/constants";
import { decryptJson, encryptJson, generateVaultKey } from "@/lib/crypto/vault";
import {
  ITEM_TYPE_LIST,
  applyFieldChange,
  createEmptyCustomField,
  createRecoveryCode,
  getDefaultTypeData,
  getItemLogin,
  getItemSearchText,
  getItemSecret,
  getItemTypeDef,
  getItemUrl,
  isFieldRequired,
  isFieldVisible,
  normalizeItemPayload,
  serializeItemPayload,
  validateItemForm,
  type ItemFieldDef,
} from "@/lib/items/registry";
import { parseItemPayload } from "@/lib/items/schema";
import type { CustomField, ItemType, ItemTypeData, VaultItemPayload } from "@/lib/types";

function validValue(field: ItemFieldDef, data: ItemTypeData): string {
  if (field.kind === "recovery_codes") return "";
  if (field.kind === "select") return field.defaultValue ?? field.options?.[0]?.value ?? "";
  if (field.kind === "url") return "https://example.com";
  if (field.kind === "email") return "user@example.com";
  if (field.kind === "date") return "2026-01-01";
  if (field.kind === "number") {
    if (field.key === "port") {
      if (data.connectionType === "rdp") return "3389";
      if (data.dbType === "mysql" || data.dbType === "mariadb") return "3306";
      return field.defaultValue ?? "22";
    }
    return field.defaultValue ?? "993";
  }
  if (field.key === "privateKey") return "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----";
  if (field.key === "publicKey") return "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIexample user@host";
  if (field.key === "fingerprint" || field.key === "hostKeyFingerprint") return "SHA256:abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";
  if (field.key === "cardNumber") return "4111 1111 1111 1111";
  if (field.key === "expiryDate") return "12/29";
  if (field.key === "pin") return "1234";
  if (field.key === "secret" && field.label.includes("TOTP")) return "JBSWY3DPEHPK3PXP";
  if (field.key === "seedPhrase") return "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
  if (field.key === "privateKey" && field.label === "Private Key") return "0x0123456789abcdef";
  if (field.key === "connectionString") return "postgres://user:pass@localhost:5432/db";
  return "test-value";
}

function validData(type: ItemType): ItemTypeData {
  const data = getDefaultTypeData(type);
  for (const field of getItemTypeDef(type).fields) {
    if (!isFieldVisible(field, data)) continue;
    if (field.kind === "recovery_codes") {
      data[field.key] = [createRecoveryCode("ABCD-1234")];
      continue;
    }
    data[field.key] = validValue(field, data);
  }
  return data;
}

describe("item type registry", () => {
  it("defines all requested types with unique ids and fields", () => {
    const types = ITEM_TYPE_LIST.map((entry) => entry.type);
    expect(types).toEqual(
      expect.arrayContaining([
        "login",
        "password",
        "api_key",
        "server",
        "ssh_key",
        "database",
        "email",
        "wifi",
        "secure_note",
        "totp",
        "recovery_codes",
        "card",
        "identity",
        "license",
        "crypto_wallet",
        "cloud",
      ]),
    );
    expect(new Set(types).size).toBe(types.length);
    for (const entry of ITEM_TYPE_LIST) {
      expect(entry.fields.length).toBeGreaterThan(0);
      expect(new Set(entry.fields.map((field) => field.key)).size).toBe(entry.fields.length);
      expect(entry.schemaVersion).toBe(2);
    }
  });

  it("changes visible fields for API auth methods, server connections, wallets and cloud providers", () => {
    const api = getItemTypeDef("api_key");
    const apiKeyData = { ...getDefaultTypeData("api_key"), authMethod: "api_key" };
    const bearerData = { ...getDefaultTypeData("api_key"), authMethod: "bearer" };
    const visibleApi = api.fields.filter((field) => isFieldVisible(field, apiKeyData)).map((field) => field.key);
    const visibleBearer = api.fields.filter((field) => isFieldVisible(field, bearerData)).map((field) => field.key);
    expect(visibleApi).toEqual(expect.arrayContaining(["keyName", "apiKey", "headerName", "tokenPrefix"]));
    expect(visibleApi).not.toContain("bearerToken");
    expect(visibleBearer).toContain("bearerToken");
    expect(visibleBearer).not.toContain("apiKey");

    const server = getItemTypeDef("server");
    const ssh = { ...getDefaultTypeData("server"), connectionType: "ssh", authMethod: "ssh_key" };
    const rdp = { ...getDefaultTypeData("server"), connectionType: "rdp" };
    const web = { ...getDefaultTypeData("server"), connectionType: "web" };
    const visibleSsh = server.fields.filter((field) => isFieldVisible(field, ssh)).map((field) => field.key);
    const visibleRdp = server.fields.filter((field) => isFieldVisible(field, rdp)).map((field) => field.key);
    const visibleWeb = server.fields.filter((field) => isFieldVisible(field, web)).map((field) => field.key);
    expect(visibleSsh).toEqual(expect.arrayContaining(["host", "port", "username", "authMethod", "sshKeyId", "hostKeyFingerprint"]));
    expect(visibleSsh).not.toContain("domain");
    expect(visibleRdp).toEqual(expect.arrayContaining(["host", "port", "username", "domain", "gateway", "password"]));
    expect(visibleRdp).not.toContain("sshKeyId");
    expect(visibleWeb).toEqual(expect.arrayContaining(["url", "username", "password", "twoFactorInfo"]));
    expect(visibleWeb).not.toContain("host");

    const wallet = getItemTypeDef("crypto_wallet");
    const seed = { ...getDefaultTypeData("crypto_wallet"), walletType: "seed_phrase" };
    const keystore = { ...getDefaultTypeData("crypto_wallet"), walletType: "keystore" };
    const visibleSeed = wallet.fields.filter((field) => isFieldVisible(field, seed)).map((field) => field.key);
    const visibleKeystore = wallet.fields.filter((field) => isFieldVisible(field, keystore)).map((field) => field.key);
    expect(visibleSeed).toEqual(expect.arrayContaining(["seedPhrase", "passphrase", "derivationPath"]));
    expect(visibleSeed).not.toContain("keystorePassword");
    expect(visibleKeystore).toContain("keystorePassword");
    expect(visibleKeystore).not.toContain("seedPhrase");

    const cloud = getItemTypeDef("cloud");
    const aws = { ...getDefaultTypeData("cloud"), provider: "aws" };
    const azure = { ...getDefaultTypeData("cloud"), provider: "azure" };
    const visibleAws = cloud.fields.filter((field) => isFieldVisible(field, aws)).map((field) => field.key);
    const visibleAzure = cloud.fields.filter((field) => isFieldVisible(field, azure)).map((field) => field.key);
    expect(visibleAws).toEqual(expect.arrayContaining(["accountId", "accessKeyId", "secretAccessKey", "sessionToken"]));
    expect(visibleAws).not.toContain("tenantId");
    expect(visibleAzure).toEqual(expect.arrayContaining(["tenantId", "clientId", "clientSecret"]));
    expect(visibleAzure).not.toContain("accessKeyId");
  });

  it("applies default ports when connection or database type changes", () => {
    const server = applyFieldChange("server", getDefaultTypeData("server"), "connectionType", "rdp");
    expect(server.port).toBe("3389");
    const customPort = applyFieldChange("server", { ...server, port: "2222" }, "connectionType", "ssh");
    expect(customPort.port).toBe("2222");
    const db = applyFieldChange("database", getDefaultTypeData("database"), "dbType", "mongodb");
    expect(db.port).toBe("27017");
  });

  it("validates required fields and formats without exposing secret values", () => {
    const errors = validateItemForm({
      type: "api_key",
      title: "",
      description: "",
      data: { ...getDefaultTypeData("api_key"), authMethod: "api_key", keyName: "", apiKey: "", headerName: "" },
      customFields: [],
    });
    expect(errors.title).toBeTruthy();
    expect(errors.apiKey).toBeTruthy();
    expect(errors.headerName).toBeTruthy();
    expect(Object.values(errors).join(" ")).not.toContain("secret");

    const totpErrors = validateItemForm({
      type: "totp",
      title: "TOTP",
      description: "",
      data: { ...getDefaultTypeData("totp"), secret: "not base32!" },
      customFields: [],
    });
    expect(totpErrors.secret).toBeTruthy();

    const cardErrors = validateItemForm({
      type: "card",
      title: "Card",
      description: "",
      data: { ...getDefaultTypeData("card"), cardholderName: "A", cardNumber: "1234", expiryDate: "13/29" },
      customFields: [],
    });
    expect(cardErrors.cardNumber).toBeTruthy();
    expect(cardErrors.expiryDate).toBeTruthy();

    const recoveryErrors = validateItemForm({
      type: "recovery_codes",
      title: "Codes",
      description: "",
      data: { ...getDefaultTypeData("recovery_codes"), codes: [] },
      customFields: [],
    });
    expect(recoveryErrors.codes).toBeTruthy();
  });

  it("creates valid payloads for every type and round-trips through Zod", () => {
    for (const entry of ITEM_TYPE_LIST) {
      const data = validData(entry.type);
      const customFields: CustomField[] = [
        { ...createEmptyCustomField(0), label: "PIN", value: "0012", type: "secret", secret: true },
        { ...createEmptyCustomField(1), label: "Заметка", value: "строка 1\nстрока 2", type: "multiline", secret: false },
      ];
      const errors = validateItemForm({ type: entry.type, title: `Test ${entry.type}`, description: "Заметки", data, customFields });
      expect(errors, `${entry.type}: ${JSON.stringify(errors)}`).toEqual({});
      const payload = serializeItemPayload({ type: entry.type, title: `Test ${entry.type}`, description: "Заметки", data, customFields });
      expect(payload.schemaVersion).toBe(2);
      expect(payload.type).toBe(entry.type);
      expect(payload.customFields.map((field) => field.order)).toEqual([0, 1]);
      expect(() => parseItemPayload(payload)).not.toThrow();
      const normalized = normalizeItemPayload(payload);
      expect(normalized.type).toBe(payload.type);
      expect(normalized.title).toBe(payload.title);
      expect(normalized.customFields).toEqual(payload.customFields);
      for (const [key, value] of Object.entries(payload.typeSpecificData)) {
        expect(normalized.typeSpecificData[key]).toEqual(value);
      }
    }
  });

  it("keeps only visible fields of the selected type on serialization", () => {
    const data = {
      ...getDefaultTypeData("api_key"),
      authMethod: "bearer",
      apiKey: "old-api-key",
      bearerToken: "new-bearer-token",
      headerName: "X-API-Key",
    };
    const payload = serializeItemPayload({ type: "api_key", title: "API", description: "", data, customFields: [] });
    expect(payload.typeSpecificData.bearerToken).toBe("new-bearer-token");
    expect(payload.typeSpecificData.apiKey).toBeUndefined();
    expect(payload.typeSpecificData.headerName).toBeUndefined();
  });

  it("migrates legacy flat records without losing any old field", () => {
    const legacy = {
      type: "api_key",
      title: "Old API",
      url: "https://api.example.com",
      username: "old-key-name",
      password: "old-secret-token",
      email: "old@example.com",
      phone: "+79990000000",
      description: "Old notes",
      customFields: [{ id: "legacy-1", label: "Recovery", value: "AAAA-BBBB", secret: true }],
      unknownField: "keep me",
    };
    const payload = normalizeItemPayload(legacy);
    expect(payload.schemaVersion).toBe(2);
    expect(payload.type).toBe("api_key");
    expect(payload.title).toBe("Old API");
    expect(payload.description).toBe("Old notes");
    expect(payload.typeSpecificData.endpoint).toBe("https://api.example.com");
    expect(payload.typeSpecificData.keyName).toBe("old-key-name");
    expect(payload.typeSpecificData.apiKey).toBe("old-secret-token");
    expect(payload.typeSpecificData.authMethod).toBe("api_key");
    const labels = payload.customFields.map((field) => field.label);
    expect(labels).toEqual(expect.arrayContaining(["Recovery", "Email (из старой записи)", "Телефон (из старой записи)", "unknownField"]));
    expect(payload.customFields.find((field) => field.label === "Recovery")).toMatchObject({ type: "secret", secret: true, value: "AAAA-BBBB" });
    expect(payload.customFields.find((field) => field.label === "unknownField")?.value).toBe("keep me");
    expect(() => parseItemPayload(payload)).not.toThrow();
  });

  it("migrates old login, ssh key and empty records and keeps helper summaries", () => {
    const login = normalizeItemPayload({
      type: "login",
      title: "Old login",
      url: "https://github.com",
      username: "octocat",
      password: "secret",
      email: "octocat@example.com",
      phone: "+10000000000",
      description: "notes",
      customFields: [],
    });
    expect(getItemUrl(login)).toBe("https://github.com");
    expect(getItemLogin(login)).toBe("octocat");
    expect(getItemSecret(login)).toBe("secret");
    expect(getItemSearchText(login)).toContain("github");
    expect(getItemSearchText(login)).not.toContain("secret");

    const ssh = normalizeItemPayload({
      type: "ssh_key",
      title: "Old key",
      username: "laptop",
      password: "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----",
      url: "https://example.com",
      email: "",
      phone: "",
      description: "",
      customFields: [],
    });
    expect(ssh.type).toBe("ssh_key");
    expect(ssh.typeSpecificData.privateKey).toContain("BEGIN OPENSSH PRIVATE KEY");
    expect(ssh.typeSpecificData.comment).toBe("laptop");
    expect(ssh.customFields.some((field) => field.value === "https://example.com")).toBe(true);

    const empty = normalizeItemPayload({ type: "login", title: "Empty", url: "", username: "", password: "", email: "", phone: "", description: "", customFields: [] });
    expect(validateItemForm({ type: empty.type, title: empty.title, description: empty.description, data: empty.typeSpecificData, customFields: empty.customFields })).toEqual({});
  });

  it("accepts long multiline SSH keys and rejects values over the field limit", () => {
    const longKey = `-----BEGIN OPENSSH PRIVATE KEY-----\n${"A".repeat(90000)}\n-----END OPENSSH PRIVATE KEY-----`;
    const data = { ...getDefaultTypeData("ssh_key"), algorithm: "ed25519", privateKey: longKey };
    expect(validateItemForm({ type: "ssh_key", title: "Long key", description: "", data, customFields: [] })).toEqual({});
    const tooLong = { ...data, privateKey: `${longKey}${"A".repeat(20000)}` };
    expect(validateItemForm({ type: "ssh_key", title: "Long key", description: "", data: tooLong, customFields: [] }).privateKey).toBeTruthy();
  });

  it("encrypts and decrypts the new payload with the existing vault crypto", async () => {
    const key = await generateVaultKey();
    const payload: VaultItemPayload = serializeItemPayload({
      type: "ssh_key",
      title: "Production key",
      description: "line 1\nline 2",
      data: {
        ...getDefaultTypeData("ssh_key"),
        algorithm: "ed25519",
        privateKey: "-----BEGIN OPENSSH PRIVATE KEY-----\nLINE1\nLINE2\n-----END OPENSSH PRIVATE KEY-----\n",
        publicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIexample user@host",
        passphrase: "pass phrase with spaces",
        fingerprint: "SHA256:abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG",
      },
      customFields: [{ ...createEmptyCustomField(0), label: "Token", value: "00123", type: "secret", secret: true }],
    });
    const encrypted = await encryptJson(payload, key, dataAad("item", "user-1", "item-1"));
    expect(JSON.stringify(encrypted)).not.toContain("BEGIN OPENSSH PRIVATE KEY");
    expect(JSON.stringify(encrypted)).not.toContain("pass phrase");
    const decrypted = await decryptJson<VaultItemPayload>(encrypted, key, dataAad("item", "user-1", "item-1"));
    expect(decrypted).toEqual(payload);
    expect(decrypted.typeSpecificData.privateKey).toBe(payload.typeSpecificData.privateKey);
    expect(decrypted.typeSpecificData.privateKey).toContain("\n");
  });
});
