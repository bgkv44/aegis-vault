"use client";

import * as React from "react";
import { toast } from "sonner";
import { ApiClientError, apiFetch, errorMessage } from "@/lib/client-api";
import { DEVICE_CHALLENGE_PURPOSE, dataAad } from "@/lib/crypto/constants";
import {
  createDeviceIdentity,
  isDeviceCryptoSupported,
  signDeviceChallenge,
  unwrapVaultKeyFromDevice,
} from "@/lib/crypto/device";
import {
  computeVaultKeyVerifier,
  decryptJson,
  encryptJson,
  generateRecoveryKey,
  unwrapVaultKey,
  VaultCryptoError,
  wrapVaultKey,
  wrapVaultKeyWithRecovery,
  zeroize,
} from "@/lib/crypto/vault";
import { deviceChallengeMessage } from "@/lib/device-auth";
import {
  deleteDeviceCredential,
  getDeviceCredential,
  isTrustedDeviceSupported,
  saveDeviceCredential,
} from "@/lib/device-store";
import { describeUserAgent } from "@/lib/user-agent";
import { normalizeItemPayload } from "@/lib/items/registry";
import type {
  CategoryDTO,
  CategoryPayload,
  CryptoVersion,
  DeviceChallengeDTO,
  DeviceUnlockDTO,
  FavoriteTarget,
  ItemDTO,
  ItemType,
  MasterEnvelopeDTO,
  ItemRevisionDTO,
  NoteDTO,
  NotePayload,
  NotebookDTO,
  NotebookPayload,
  PolicyDTO,
  RecoveryEnvelopeDTO,
  SyncDTO,
  TagDTO,
  TagInputDTO,
  TagPayload,
  TrustedDeviceDTO,
  VaultEnvelopesDTO,
  VaultItemPayload,
} from "@/lib/types";
import type { SessionUser } from "@/lib/types";

export type CategoryEntity = { dto: CategoryDTO; payload: CategoryPayload };
export type TagEntity = { dto: TagDTO; payload: TagPayload };
export type ItemEntity = { dto: ItemDTO; payload: VaultItemPayload };
export type NoteEntity = { dto: NoteDTO; payload: NotePayload };
export type NotebookEntity = { dto: NotebookDTO; payload: NotebookPayload };
export type ItemRevisionEntity = { id: string; createdAt: string; payload: VaultItemPayload };

export type VaultStatus = "loading" | "locked" | "unlocking" | "unlocked" | "error";

type VaultData = {
  items: ItemEntity[];
  categories: CategoryEntity[];
  tags: TagEntity[];
  notes: NoteEntity[];
  notebooks: NotebookEntity[];
  favorites: Set<string>;
};

const EMPTY_DATA: VaultData = {
  items: [],
  categories: [],
  tags: [],
  notes: [],
  notebooks: [],
  favorites: new Set(),
};

export function favoriteKey(targetType: FavoriteTarget, targetId: string): string {
  return `${targetType}:${targetId}`;
}

export type NotePatch = {
  payload?: NotePayload;
  notebookId?: string | null;
  tagNames?: string[];
};

type VaultContextValue = {
  user: SessionUser;
  status: VaultStatus;
  error: string | null;
  envelopes: VaultEnvelopesDTO | null;
  policy: PolicyDTO;
  autoLockMinutes: number;
  activityRef: React.MutableRefObject<number>;
  items: ItemEntity[];
  categories: CategoryEntity[];
  tags: TagEntity[];
  notes: NoteEntity[];
  notebooks: NotebookEntity[];
  favorites: Set<string>;
  decryptionFailures: number;
  itemDialog: { open: boolean; itemId: string | null; initialType: ItemType | null };
  openItemDialog: (itemId: string | null, initialType?: ItemType) => void;
  closeItemDialog: () => void;
  deviceAutoUnlockStatus: "idle" | "checking" | "failed" | "success";
  hasDeviceCredential: boolean;
  tryDeviceAutoUnlock: () => Promise<boolean>;
  enrollCurrentDevice: (name?: string) => Promise<TrustedDeviceDTO>;
  refreshDeviceCredential: () => Promise<void>;
  unlock: (masterPassword: string) => Promise<void>;
  lock: (reason?: "manual" | "idle" | "logout") => Promise<void>;
  completeRecovery: (
    requestId: string,
    vaultKey: Uint8Array,
    newMasterPassword: string,
  ) => Promise<{ revokedSessions: number; revokedDevices: number }>;
  changeMasterPassword: (currentPassword: string, newPassword: string, loginPassword: string) => Promise<void>;
  rotateRecoveryKey: (loginPassword: string) => Promise<string>;
  refresh: () => Promise<void>;
  createItem: (payload: VaultItemPayload, categoryId: string | null, tagNames: string[]) => Promise<string>;
  updateItem: (id: string, payload: VaultItemPayload, categoryId: string | null, tagNames: string[]) => Promise<void>;
  moveItem: (id: string, categoryId: string | null) => Promise<void>;
  duplicateItem: (id: string) => Promise<string>;
  trashItem: (id: string) => Promise<void>;
  restoreItem: (id: string) => Promise<void>;
  purgeItem: (id: string) => Promise<void>;
  getItemHistory: (id: string) => Promise<ItemRevisionEntity[]>;
  toggleFavorite: (targetType: FavoriteTarget, targetId: string) => Promise<void>;
  createCategory: (payload: CategoryPayload, parentId: string | null) => Promise<string>;
  updateCategory: (id: string, payload: CategoryPayload, parentId: string | null) => Promise<void>;
  deleteCategory: (id: string) => Promise<void>;
  deleteTag: (id: string) => Promise<void>;
  createNote: (payload: NotePayload, notebookId: string | null, tagNames: string[]) => Promise<string>;
  updateNote: (id: string, patch: NotePatch) => Promise<void>;
  trashNote: (id: string) => Promise<void>;
  restoreNote: (id: string) => Promise<void>;
  purgeNote: (id: string) => Promise<void>;
  createNotebook: (payload: NotebookPayload) => Promise<string>;
  updateNotebook: (id: string, payload: NotebookPayload) => Promise<void>;
  deleteNotebook: (id: string) => Promise<void>;
  emptyTrash: () => Promise<{ items: number; notes: number }>;
};

const VaultContext = React.createContext<VaultContextValue | null>(null);

export function useVault(): VaultContextValue {
  const value = React.useContext(VaultContext);
  if (!value) throw new Error("useVault must be used inside VaultProvider");
  return value;
}

export function VaultProvider({ user, children }: { user: SessionUser; children: React.ReactNode }) {
  const [status, setStatusState] = React.useState<VaultStatus>("loading");
  const [error, setError] = React.useState<string | null>(null);
  const [envelopes, setEnvelopes] = React.useState<VaultEnvelopesDTO | null>(null);
  const [policy, setPolicy] = React.useState<PolicyDTO>({
    vaultAutoLockMinutes: 15,
    loginMaxAttempts: 5,
    loginWindowMinutes: 15,
    loginLockMinutes: 15,
  });
  const [data, setData] = React.useState<VaultData>(EMPTY_DATA);
  const [decryptionFailures, setDecryptionFailures] = React.useState(0);
  const [deviceAutoUnlockStatus, setDeviceAutoUnlockStatus] = React.useState<
    "idle" | "checking" | "failed" | "success"
  >("idle");
  const [hasDeviceCredential, setHasDeviceCredential] = React.useState(false);
  const [itemDialog, setItemDialog] = React.useState<{ open: boolean; itemId: string | null; initialType: ItemType | null }>({
    open: false,
    itemId: null,
    initialType: null,
  });

  const statusRef = React.useRef<VaultStatus>("loading");
  const keyRef = React.useRef<Uint8Array | null>(null);
  const dataRef = React.useRef<VaultData>(EMPTY_DATA);
  const envelopesRef = React.useRef<VaultEnvelopesDTO | null>(null);
  const autoLockMinutesRef = React.useRef(15);
  const autoLockTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const activityRef = React.useRef<number>(Date.now());
  const autoUnlockAttemptedRef = React.useRef(false);
  const autoUnlockAttemptRef = React.useRef(0);
  const mountedRef = React.useRef(true);

  const setStatus = React.useCallback((next: VaultStatus) => {
    statusRef.current = next;
    setStatusState(next);
  }, []);

  const commit = React.useCallback((next: VaultData) => {
    dataRef.current = next;
    setData(next);
  }, []);

  const setEnvelopesBoth = React.useCallback((next: VaultEnvelopesDTO | null) => {
    envelopesRef.current = next;
    setEnvelopes(next);
  }, []);

  const scheduleAutoLock = React.useCallback(() => {
    if (autoLockTimer.current) clearTimeout(autoLockTimer.current);
    autoLockTimer.current = null;
    if (statusRef.current !== "unlocked") return;
    const delay = Math.max(1, autoLockMinutesRef.current) * 60 * 1000;
    autoLockTimer.current = setTimeout(() => {
      const key = keyRef.current;
      keyRef.current = null;
      void zeroize(key);
      commit(EMPTY_DATA);
      setDecryptionFailures(0);
      setItemDialog({ open: false, itemId: null, initialType: null });
      setStatus("locked");
      setDeviceAutoUnlockStatus("idle");
      toast.info("Хранилище заблокировано после бездействия", {
        description: "Введите мастер-пароль или разблокируйте сохранённое устройство.",
      });
    }, delay);
  }, [commit, setStatus]);

  const lock = React.useCallback(
    async (reason: "manual" | "idle" | "logout" = "manual") => {
      autoUnlockAttemptRef.current += 1;
      if (autoLockTimer.current) clearTimeout(autoLockTimer.current);
      autoLockTimer.current = null;
      const key = keyRef.current;
      keyRef.current = null;
      await zeroize(key);
      commit(EMPTY_DATA);
      setDecryptionFailures(0);
      setError(null);
      setItemDialog({ open: false, itemId: null, initialType: null });
      setDeviceAutoUnlockStatus("idle");
      setStatus("locked");
      if (reason === "manual") {
        toast.success("Хранилище заблокировано", { description: "Ключи удалены из памяти." });
      }
    },
    [commit, setStatus],
  );

  // Clear the Vault Key and decrypted state when the provider unmounts (for example on logout).
  React.useEffect(() => {
    return () => {
      mountedRef.current = false;
      autoUnlockAttemptRef.current += 1;
      const key = keyRef.current;
      keyRef.current = null;
      dataRef.current = EMPTY_DATA;
      void zeroize(key);
    };
  }, []);

  // Load public envelope metadata on mount. Decrypted data stays in memory only.
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const env = await apiFetch<VaultEnvelopesDTO>("/api/vault/envelopes");
        if (cancelled) return;
        setEnvelopesBoth(env);
        autoLockMinutesRef.current = env.policy.vaultAutoLockMinutes;
        setStatus("locked");
      } catch (err) {
        if (cancelled) return;
        setError(errorMessage(err));
        setStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [setEnvelopesBoth, setStatus]);

  // Idle tracking for the auto-lock timer.
  React.useEffect(() => {
    const onActivity = () => {
      activityRef.current = Date.now();
      if (statusRef.current === "unlocked") scheduleAutoLock();
    };
    const onVisibility = () => {
      if (document.visibilityState !== "visible" || statusRef.current !== "unlocked") return;
      const elapsed = Date.now() - activityRef.current;
      if (elapsed >= autoLockMinutesRef.current * 60 * 1000) {
        void lock("idle");
      } else {
        activityRef.current = Date.now();
        scheduleAutoLock();
      }
    };
    const events: Array<keyof WindowEventMap> = ["pointerdown", "keydown", "touchstart", "wheel"];
    for (const name of events) window.addEventListener(name, onActivity, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      for (const name of events) window.removeEventListener(name, onActivity);
      document.removeEventListener("visibilitychange", onVisibility);
      if (autoLockTimer.current) clearTimeout(autoLockTimer.current);
    };
  }, [lock, scheduleAutoLock]);

  const decryptSyncData = React.useCallback(
    async (sync: SyncDTO, key: Uint8Array): Promise<{ next: VaultData; failures: number }> => {
      let failures = 0;
      const safeDecrypt = async <T,>(kind: "item" | "category" | "tag" | "note" | "notebook", row: { id: string } & { ciphertext: string; nonce: string; cryptoVersion: CryptoVersion }): Promise<T | null> => {
        try {
          return await decryptJson<T>(row, key, dataAad(kind, user.id, row.id));
        } catch {
          failures += 1;
          return null;
        }
      };

      const [categories, tags, notebooks, items, notes] = await Promise.all([
        Promise.all(
          sync.categories.map(async (dto) => {
            const payload = await safeDecrypt<CategoryPayload>("category", dto);
            return payload ? { dto, payload } : null;
          }),
        ),
        Promise.all(
          sync.tags.map(async (dto) => {
            const payload = await safeDecrypt<TagPayload>("tag", dto);
            return payload ? { dto, payload } : null;
          }),
        ),
        Promise.all(
          sync.notebooks.map(async (dto) => {
            const payload = await safeDecrypt<NotebookPayload>("notebook", dto);
            return payload ? { dto, payload } : null;
          }),
        ),
        Promise.all(
          sync.items.map(async (dto) => {
            const payload = await safeDecrypt<unknown>("item", dto);
            return payload ? { dto, payload: normalizeItemPayload(payload) } : null;
          }),
        ),
        Promise.all(
          sync.notes.map(async (dto) => {
            const payload = await safeDecrypt<NotePayload>("note", dto);
            return payload ? { dto, payload } : null;
          }),
        ),
      ]);

      const next: VaultData = {
        categories: categories.filter((row): row is CategoryEntity => row !== null),
        tags: tags.filter((row): row is TagEntity => row !== null),
        notebooks: notebooks.filter((row): row is NotebookEntity => row !== null),
        items: items.filter((row): row is ItemEntity => row !== null),
        notes: notes.filter((row): row is NoteEntity => row !== null),
        favorites: new Set(sync.favorites.map((fav) => favoriteKey(fav.targetType, fav.targetId))),
      };
      return { next, failures };
    },
    [user.id],
  );

  const loadAfterUnlock = React.useCallback(
    async (key: Uint8Array, nextEnvelopes: VaultEnvelopesDTO): Promise<void> => {
      const sync = await apiFetch<SyncDTO>("/api/vault/sync");
      const { next, failures } = await decryptSyncData(sync, key);
      await zeroize(keyRef.current);
      keyRef.current = key;
      commit(next);
      setDecryptionFailures(failures);
      setPolicy(sync.policy);
      autoLockMinutesRef.current = sync.policy.vaultAutoLockMinutes;
      const merged: VaultEnvelopesDTO = {
        ...nextEnvelopes,
        policy: { vaultAutoLockMinutes: sync.policy.vaultAutoLockMinutes },
      };
      if (!merged.keyVerifierInitialized) {
        try {
          const keyVerifier = await computeVaultKeyVerifier(key, merged.vaultId);
          await apiFetch<{ ok: true; initialized: boolean }>("/api/vault/key-verifier", {
            method: "POST",
            body: { keyVerifier },
          });
          merged.keyVerifierInitialized = true;
        } catch {
          // Do not block unlock; the server keeps the verifier uninitialized and will retry on next unlock.
        }
      }
      setEnvelopesBoth(merged);
      setError(null);
      activityRef.current = Date.now();
      setStatus("unlocked");
      scheduleAutoLock();
      if (failures > 0) {
        toast.warning(`Не удалось расшифровать записей: ${failures}`, {
          description: "Повреждённые или чужие записи пропущены.",
        });
      }
    },
    [commit, decryptSyncData, scheduleAutoLock, setEnvelopesBoth, setStatus],
  );

  const tryDeviceAutoUnlock = React.useCallback(async (): Promise<boolean> => {
    if (statusRef.current !== "locked") return false;
    const attempt = ++autoUnlockAttemptRef.current;
    const attemptIsCurrent = () =>
      mountedRef.current && attempt === autoUnlockAttemptRef.current && statusRef.current === "locked";
    setDeviceAutoUnlockStatus("checking");
    let vaultKey: Uint8Array | null = null;
    try {
      const credential = await getDeviceCredential(user.id);
      if (!attemptIsCurrent()) return false;
      if (!credential) {
        setHasDeviceCredential(false);
        setDeviceAutoUnlockStatus("failed");
        return false;
      }
      setHasDeviceCredential(true);
      const env = envelopesRef.current;
      if (!env || env.vaultId !== credential.vaultId) {
        throw new Error("Сохранённое устройство не соответствует этому хранилищу");
      }
      const challenge = await apiFetch<DeviceChallengeDTO>(
        `/api/account/devices/${credential.deviceId}/challenge`,
        { method: "POST", body: { purpose: DEVICE_CHALLENGE_PURPOSE } },
      );
      if (!attemptIsCurrent()) return false;
      const message = deviceChallengeMessage({
        challengeId: challenge.challengeId,
        challenge: challenge.challenge,
        userId: user.id,
        deviceId: credential.deviceId,
        sessionId: challenge.sessionId,
        purpose: DEVICE_CHALLENGE_PURPOSE,
        origin: challenge.origin,
      });
      const signature = await signDeviceChallenge(credential.signingKey, message);
      if (!attemptIsCurrent()) return false;
      const unlocked = await apiFetch<DeviceUnlockDTO>(`/api/account/devices/${credential.deviceId}/verify`, {
        method: "POST",
        body: { challengeId: challenge.challengeId, challenge: challenge.challenge, signature },
      });
      if (unlocked.deviceId !== credential.deviceId || unlocked.vaultId !== credential.vaultId) {
        throw new Error("Ответ сервера не соответствует сохранённому устройству");
      }
      vaultKey = await unwrapVaultKeyFromDevice({
        envelope: unlocked.envelope,
        unlockKey: credential.unlockKey,
        userId: user.id,
        vaultId: credential.vaultId,
        deviceId: credential.deviceId,
      });
      if (!attemptIsCurrent()) {
        await zeroize(vaultKey);
        vaultKey = null;
        return false;
      }
      await loadAfterUnlock(vaultKey, env);
      vaultKey = null;
      if (attempt === autoUnlockAttemptRef.current) setDeviceAutoUnlockStatus("success");
      return true;
    } catch (err) {
      await zeroize(vaultKey);
      if (!mountedRef.current || attempt !== autoUnlockAttemptRef.current) return false;
      const permanent =
        err instanceof ApiClientError
          ? err.status >= 400 && err.status < 500 && err.status !== 401 && err.status !== 429
          : true;
      if (permanent) {
        try {
          await deleteDeviceCredential(user.id);
        } catch {
          // Local storage can be unavailable; fall back to the master password.
        }
        setHasDeviceCredential(false);
      }
      setDeviceAutoUnlockStatus("failed");
      return false;
    }
  }, [loadAfterUnlock, user.id]);

  // Run the trusted-device auto-unlock only when the vault first loads after sign-in/reload.
  React.useEffect(() => {
    if (status !== "locked" || !envelopes || autoUnlockAttemptedRef.current) return;
    mountedRef.current = true;
    autoUnlockAttemptedRef.current = true;
    void (async () => {
      const credential = await getDeviceCredential(user.id).catch(() => null);
      if (!mountedRef.current) return;
      setHasDeviceCredential(Boolean(credential));
      if (credential && statusRef.current === "locked") await tryDeviceAutoUnlock();
    })();
  }, [status, envelopes, user.id, tryDeviceAutoUnlock]);

  const unlock = React.useCallback(
    async (masterPassword: string) => {
      const env = envelopesRef.current;
      if (!env) throw new Error("Хранилище не загружено");
      autoUnlockAttemptRef.current += 1;
      setDeviceAutoUnlockStatus("idle");
      setError(null);
      setStatus("unlocking");
      let key: Uint8Array | null = null;
      try {
        key = await unwrapVaultKey(env.master, masterPassword, env.vaultId);
      } catch (err) {
        setError(
          err instanceof VaultCryptoError
            ? "Неверный мастер-пароль"
            : "Не удалось разблокировать хранилище",
        );
        setStatus("locked");
        throw new Error("Неверный мастер-пароль");
      }
      try {
        await loadAfterUnlock(key, env);
        key = null;
      } catch (err) {
        await zeroize(key);
        setError("Не удалось загрузить данные хранилища");
        setStatus("locked");
        throw err;
      }
    },
    [loadAfterUnlock, setStatus],
  );

  /**
   * Finishes an admin-initiated recovery. The caller already unwrapped the
   * existing Vault Key locally with the Recovery Key. This function only
   * re-wraps that same key with the new master password. No plaintext secret,
   * Recovery Key or Vault Key is sent to the server, and the Recovery Key
   * envelope plus all encrypted vault rows stay unchanged.
   */
  const completeRecovery = React.useCallback(
    async (
      requestId: string,
      vaultKey: Uint8Array,
      newMasterPassword: string,
    ): Promise<{ revokedSessions: number; revokedDevices: number }> => {
      const env = envelopesRef.current;
      if (!env) throw new Error("Хранилище не загружено");
      if (vaultKey.length !== 32) throw new Error("Некорректный ключ хранилища");
      setError(null);
      const masterEnvelope: MasterEnvelopeDTO = await wrapVaultKey(vaultKey, newMasterPassword, env.vaultId);
      let result: { ok: true; keyVersion: number; revokedSessions: number; revokedDevices: number } | null = null;
      try {
        result = await apiFetch<{ ok: true; keyVersion: number; revokedSessions: number; revokedDevices: number }>(
          `/api/vault/recovery/${requestId}/complete`,
          {
            method: "POST",
            body: { masterEnvelope, expectedKeyVersion: env.keyVersion },
          },
        );
      } catch (err) {
        // A network drop after the server committed must not force a second attempt.
        let fresh: VaultEnvelopesDTO | null = null;
        try {
          fresh = await apiFetch<VaultEnvelopesDTO>("/api/vault/envelopes");
        } catch {
          // keep the original error
        }
        if (
          fresh &&
          fresh.master.ciphertext === masterEnvelope.ciphertext &&
          fresh.master.nonce === masterEnvelope.nonce &&
          fresh.master.salt === masterEnvelope.salt
        ) {
          result = { ok: true, keyVersion: fresh.keyVersion, revokedSessions: 0, revokedDevices: 0 };
        } else {
          if (fresh) setEnvelopesBoth(fresh);
          throw err;
        }
      }

      const updatedEnvelopes: VaultEnvelopesDTO = {
        ...env,
        keyVersion: result.keyVersion,
        master: masterEnvelope,
      };
      setEnvelopesBoth(updatedEnvelopes);
      try {
        await deleteDeviceCredential(user.id);
      } catch {
        // Local storage can be unavailable; the server already revoked the device.
      }
      setHasDeviceCredential(false);
      setDeviceAutoUnlockStatus("idle");
      if (statusRef.current === "unlocked") {
        return { revokedSessions: result.revokedSessions, revokedDevices: result.revokedDevices };
      }
      setStatus("unlocking");
      try {
        await loadAfterUnlock(vaultKey, updatedEnvelopes);
        return { revokedSessions: result.revokedSessions, revokedDevices: result.revokedDevices };
      } catch (err) {
        setStatus("locked");
        setError("Доступ восстановлен, но не удалось загрузить хранилище");
        throw err;
      }
    },
    [loadAfterUnlock, setEnvelopesBoth, setStatus, user.id],
  );

  const changeMasterPassword = React.useCallback(
    async (currentPassword: string, newPassword: string, loginPassword: string) => {
    const env = envelopesRef.current;
    const key = keyRef.current;
    if (!env || !key) throw new Error("Хранилище заблокировано");
    let candidate: Uint8Array | null = null;
    try {
      candidate = await unwrapVaultKey(env.master, currentPassword, env.vaultId);
    } catch {
      throw new Error("Неверный текущий мастер-пароль");
    }
    let same = candidate.length === key.length;
    let diff = 0;
    for (let i = 0; i < Math.min(candidate.length, key.length); i += 1) diff |= candidate[i]! ^ key[i]!;
    await zeroize(candidate);
    if (!same || diff !== 0) throw new Error("Неверный текущий мастер-пароль");
    const masterEnvelope = await wrapVaultKey(key, newPassword, env.vaultId);
    const keyVerifier = await computeVaultKeyVerifier(key, env.vaultId);
    const result = await apiFetch<{ ok: true; keyVersion: number }>("/api/vault/master-password/change", {
      method: "POST",
      body: { masterEnvelope, loginPassword, keyVerifier },
    });
    setEnvelopesBoth({ ...env, master: masterEnvelope, keyVersion: result.keyVersion });
    },
    [setEnvelopesBoth],
  );

  const rotateRecoveryKey = React.useCallback(
    async (loginPassword: string): Promise<string> => {
      const env = envelopesRef.current;
      const key = keyRef.current;
      if (!env || !key) throw new Error("Хранилище заблокировано");
      const newRecoveryKey = await generateRecoveryKey();
      const recoveryEnvelope = await wrapVaultKeyWithRecovery(key, newRecoveryKey, env.vaultId);
      const keyVerifier = await computeVaultKeyVerifier(key, env.vaultId);
      await apiFetch("/api/vault/recovery-envelope", {
        method: "PUT",
        body: { recoveryEnvelope, loginPassword, keyVerifier },
      });
      setEnvelopesBoth({ ...env, recovery: recoveryEnvelope });
      return newRecoveryKey;
    },
    [setEnvelopesBoth],
  );

  const refresh = React.useCallback(async () => {
    const key = keyRef.current;
    const env = envelopesRef.current;
    if (!key || !env) return;
    const sync = await apiFetch<SyncDTO>("/api/vault/sync");
    const { next, failures } = await decryptSyncData(sync, key);
    commit(next);
    setDecryptionFailures(failures);
    setPolicy(sync.policy);
    autoLockMinutesRef.current = sync.policy.vaultAutoLockMinutes;
  }, [commit, decryptSyncData]);

  const requireKey = React.useCallback((): { key: Uint8Array; env: VaultEnvelopesDTO } => {
    const key = keyRef.current;
    const env = envelopesRef.current;
    if (!key || !env || statusRef.current !== "unlocked") throw new Error("Хранилище заблокировано");
    return { key, env };
  }, []);

  const refreshDeviceCredential = React.useCallback(async (): Promise<void> => {
    const credential = await getDeviceCredential(user.id).catch(() => null);
    setHasDeviceCredential(Boolean(credential));
    if (!credential) setDeviceAutoUnlockStatus("idle");
  }, [user.id]);

  const enrollCurrentDevice = React.useCallback(
    async (name?: string): Promise<TrustedDeviceDTO> => {
      if (!isTrustedDeviceSupported() || !isDeviceCryptoSupported()) {
        throw new Error("Браузер не поддерживает автоматическую разблокировку");
      }
      const { key, env } = requireKey();
      const profile = describeUserAgent(typeof navigator === "undefined" ? null : navigator.userAgent);
      const displayName = (name?.trim() || profile.title).slice(0, 60);
      const identity = await createDeviceIdentity({
        userId: user.id,
        vaultId: env.vaultId,
        keyVersion: env.keyVersion,
        vaultKey: key,
        name: displayName,
      });
      await saveDeviceCredential({
        userId: user.id,
        deviceId: identity.deviceId,
        vaultId: env.vaultId,
        name: displayName,
        publicKey: identity.publicKey,
        signingKey: identity.signingKey,
        unlockKey: identity.unlockKey,
        createdAt: new Date().toISOString(),
      });
      try {
        const stored = await getDeviceCredential(user.id);
        if (!stored || stored.deviceId !== identity.deviceId) {
          throw new Error("Не удалось сохранить ключ устройства в этом браузере");
        }
        const result = await apiFetch<{ device: TrustedDeviceDTO }>("/api/account/devices", {
          method: "POST",
          body: {
            deviceId: identity.deviceId,
            name: displayName,
            publicKey: identity.publicKey,
            algorithm: identity.algorithm,
            envelope: identity.envelope,
          },
        });
        if (!result.device || result.device.id !== identity.deviceId || result.device.status !== "active") {
          throw new Error("Сервер не подтвердил регистрацию устройства");
        }
        setHasDeviceCredential(true);
        return result.device;
      } catch (err) {
        try {
          await deleteDeviceCredential(user.id);
        } catch {
          // Ignore cleanup errors; the user can still unlock with the master password.
        }
        setHasDeviceCredential(false);
        throw err;
      }
    },
    [requireKey, user.id],
  );

  const resolveTags = React.useCallback(
    async (
      names: string[],
      key: Uint8Array,
    ): Promise<{ inputs: TagInputDTO[]; newEntities: TagEntity[] }> => {
      const clean = [...new Set(names.map((name) => name.trim()).filter(Boolean))].slice(0, 40);
      const existing = dataRef.current.tags;
      const inputs: TagInputDTO[] = [];
      const newEntities: TagEntity[] = [];
      for (const name of clean) {
        const found = existing.find((tag) => tag.payload.name.toLowerCase() === name.toLowerCase());
        if (found) {
          inputs.push({
            id: found.dto.id,
            ciphertext: found.dto.ciphertext,
            nonce: found.dto.nonce,
            cryptoVersion: found.dto.cryptoVersion as "v1",
          });
          continue;
        }
        const alreadyNew = newEntities.find((tag) => tag.payload.name.toLowerCase() === name.toLowerCase());
        if (alreadyNew) {
          inputs.push({
            id: alreadyNew.dto.id,
            ciphertext: alreadyNew.dto.ciphertext,
            nonce: alreadyNew.dto.nonce,
            cryptoVersion: "v1",
          });
          continue;
        }
        const id = crypto.randomUUID();
        const encrypted = await encryptJson({ name: name.slice(0, 32) }, key, dataAad("tag", user.id, id));
        const dto: TagDTO = { id, ...encrypted, createdAt: new Date().toISOString() };
        newEntities.push({ dto, payload: { name: name.slice(0, 32) } });
        inputs.push({ id, ...encrypted });
      }
      return { inputs, newEntities };
    },
    [user.id],
  );

  // ── Items ────────────────────────────────────────────────

  const createItem = React.useCallback(
    async (payload: VaultItemPayload, categoryId: string | null, tagNames: string[]): Promise<string> => {
      const { key } = requireKey();
      const id = crypto.randomUUID();
      const encrypted = await encryptJson(payload, key, dataAad("item", user.id, id));
      const { inputs, newEntities } = await resolveTags(tagNames, key);
      const result = await apiFetch<{ item: ItemDTO }>("/api/items", {
        method: "POST",
        body: { id, categoryId, payload: encrypted, tags: inputs },
      });
      commit({
        ...dataRef.current,
        items: [{ dto: result.item, payload }, ...dataRef.current.items],
        tags: [...dataRef.current.tags, ...newEntities],
      });
      return id;
    },
    [commit, requireKey, resolveTags, user.id],
  );

  const updateItem = React.useCallback(
    async (id: string, payload: VaultItemPayload, categoryId: string | null, tagNames: string[]): Promise<void> => {
      const { key } = requireKey();
      const encrypted = await encryptJson(payload, key, dataAad("item", user.id, id));
      const { inputs, newEntities } = await resolveTags(tagNames, key);
      const result = await apiFetch<{ item: ItemDTO }>(`/api/items/${id}`, {
        method: "PATCH",
        body: { payload: encrypted, categoryId, tags: inputs },
      });
      commit({
        ...dataRef.current,
        items: dataRef.current.items.map((item) =>
          item.dto.id === id ? { dto: result.item, payload } : item,
        ),
        tags: [...dataRef.current.tags, ...newEntities],
      });
    },
    [commit, requireKey, resolveTags, user.id],
  );

  const moveItem = React.useCallback(
    async (id: string, categoryId: string | null): Promise<void> => {
      requireKey();
      const result = await apiFetch<{ item: ItemDTO }>(`/api/items/${id}`, {
        method: "PATCH",
        body: { categoryId },
      });
      commit({
        ...dataRef.current,
        items: dataRef.current.items.map((item) => (item.dto.id === id ? { ...item, dto: result.item } : item)),
      });
    },
    [commit, requireKey],
  );

  const duplicateItem = React.useCallback(
    async (id: string): Promise<string> => {
      const source = dataRef.current.items.find((item) => item.dto.id === id);
      if (!source) throw new Error("Запись не найдена");
      const newPayload: VaultItemPayload = normalizeItemPayload({ ...source.payload, title: `${source.payload.title} (копия)` });
      const tagNames = dataRef.current.tags
        .filter((tag) => source.dto.tagIds.includes(tag.dto.id))
        .map((tag) => tag.payload.name);
      return createItem(newPayload, source.dto.categoryId, tagNames);
    },
    [createItem],
  );

  const trashItem = React.useCallback(
    async (id: string): Promise<void> => {
      requireKey();
      const result = await apiFetch<{ item: ItemDTO }>(`/api/items/${id}`, { method: "DELETE" });
      commit({
        ...dataRef.current,
        items: dataRef.current.items.map((item) => (item.dto.id === id ? { ...item, dto: result.item } : item)),
      });
    },
    [commit, requireKey],
  );

  const restoreItem = React.useCallback(
    async (id: string): Promise<void> => {
      requireKey();
      const result = await apiFetch<{ item: ItemDTO }>(`/api/items/${id}/restore`, { method: "POST" });
      commit({
        ...dataRef.current,
        items: dataRef.current.items.map((item) => (item.dto.id === id ? { ...item, dto: result.item } : item)),
      });
    },
    [commit, requireKey],
  );

  const purgeItem = React.useCallback(
    async (id: string): Promise<void> => {
      requireKey();
      await apiFetch(`/api/items/${id}/purge`, { method: "DELETE" });
      const favorites = new Set(dataRef.current.favorites);
      favorites.delete(favoriteKey("item", id));
      commit({
        ...dataRef.current,
        items: dataRef.current.items.filter((item) => item.dto.id !== id),
        favorites,
      });
    },
    [commit, requireKey],
  );

  const getItemHistory = React.useCallback(async (id: string): Promise<ItemRevisionEntity[]> => {
    const { key } = requireKey();
    const result = await apiFetch<{ revisions: ItemRevisionDTO[] }>(`/api/items/${id}/revisions`);
    const history = await Promise.all(
      result.revisions.map(async (revision) => {
        try {
          const payload = await decryptJson<unknown>(revision, key, dataAad("item", user.id, id));
          return { id: revision.id, createdAt: revision.createdAt, payload: normalizeItemPayload(payload) };
        } catch {
          return null;
        }
      }),
    );
    return history.filter((entry): entry is ItemRevisionEntity => entry !== null);
  }, [requireKey, user.id]);

  const toggleFavorite = React.useCallback(
    async (targetType: FavoriteTarget, targetId: string): Promise<void> => {
      requireKey();
      const key = favoriteKey(targetType, targetId);
      const isFav = dataRef.current.favorites.has(key);
      if (isFav) {
        await apiFetch("/api/favorites", { method: "DELETE", body: { targetType, targetId } });
      } else {
        await apiFetch("/api/favorites", { method: "POST", body: { targetType, targetId } });
      }
      const favorites = new Set(dataRef.current.favorites);
      if (isFav) favorites.delete(key);
      else favorites.add(key);
      commit({ ...dataRef.current, favorites });
    },
    [commit, requireKey],
  );

  // ── Categories and tags ─────────────────────────────────

  const createCategory = React.useCallback(
    async (payload: CategoryPayload, parentId: string | null): Promise<string> => {
      const { key } = requireKey();
      const id = crypto.randomUUID();
      const encrypted = await encryptJson(payload, key, dataAad("category", user.id, id));
      const result = await apiFetch<{ category: CategoryDTO }>("/api/categories", {
        method: "POST",
        body: { id, parentId, payload: encrypted },
      });
      commit({
        ...dataRef.current,
        categories: [...dataRef.current.categories, { dto: result.category, payload }],
      });
      return id;
    },
    [commit, requireKey, user.id],
  );

  const updateCategory = React.useCallback(
    async (id: string, payload: CategoryPayload, parentId: string | null): Promise<void> => {
      const { key } = requireKey();
      const encrypted = await encryptJson(payload, key, dataAad("category", user.id, id));
      const result = await apiFetch<{ category: CategoryDTO }>(`/api/categories/${id}`, {
        method: "PATCH",
        body: { payload: encrypted, parentId },
      });
      commit({
        ...dataRef.current,
        categories: dataRef.current.categories.map((cat) =>
          cat.dto.id === id ? { dto: result.category, payload } : cat,
        ),
      });
    },
    [commit, requireKey, user.id],
  );

  const deleteCategory = React.useCallback(
    async (id: string): Promise<void> => {
      requireKey();
      const existing = dataRef.current.categories.find((cat) => cat.dto.id === id);
      await apiFetch(`/api/categories/${id}`, { method: "DELETE" });
      commit({
        ...dataRef.current,
        categories: dataRef.current.categories
          .filter((cat) => cat.dto.id !== id)
          .map((cat) => (cat.dto.parentId === id ? { ...cat, dto: { ...cat.dto, parentId: existing?.dto.parentId ?? null } } : cat)),
        items: dataRef.current.items.map((item) =>
          item.dto.categoryId === id ? { ...item, dto: { ...item.dto, categoryId: null } } : item,
        ),
      });
    },
    [commit, requireKey],
  );

  const deleteTag = React.useCallback(
    async (id: string): Promise<void> => {
      requireKey();
      await apiFetch(`/api/tags/${id}`, { method: "DELETE" });
      commit({
        ...dataRef.current,
        tags: dataRef.current.tags.filter((tag) => tag.dto.id !== id),
        items: dataRef.current.items.map((item) => ({
          ...item,
          dto: { ...item.dto, tagIds: item.dto.tagIds.filter((tagId) => tagId !== id) },
        })),
        notes: dataRef.current.notes.map((note) => ({
          ...note,
          dto: { ...note.dto, tagIds: note.dto.tagIds.filter((tagId) => tagId !== id) },
        })),
      });
    },
    [commit, requireKey],
  );

  // ── Notes and notebooks ─────────────────────────────────

  const createNote = React.useCallback(
    async (payload: NotePayload, notebookId: string | null, tagNames: string[]): Promise<string> => {
      const { key } = requireKey();
      const id = crypto.randomUUID();
      const encrypted = await encryptJson(payload, key, dataAad("note", user.id, id));
      const { inputs, newEntities } = await resolveTags(tagNames, key);
      const result = await apiFetch<{ note: NoteDTO }>("/api/notes", {
        method: "POST",
        body: { id, notebookId, payload: encrypted, tags: inputs },
      });
      commit({
        ...dataRef.current,
        notes: [{ dto: result.note, payload }, ...dataRef.current.notes],
        tags: [...dataRef.current.tags, ...newEntities],
      });
      return id;
    },
    [commit, requireKey, resolveTags, user.id],
  );

  const updateNote = React.useCallback(
    async (id: string, patch: NotePatch): Promise<void> => {
      const { key } = requireKey();
      const source = dataRef.current.notes.find((note) => note.dto.id === id);
      if (!source) throw new Error("Заметка не найдена");
      const body: Record<string, unknown> = {};
      let nextPayload = source.payload;
      if (patch.payload !== undefined) {
        nextPayload = patch.payload;
        body.payload = await encryptJson(nextPayload, key, dataAad("note", user.id, id));
      }
      if (patch.notebookId !== undefined) body.notebookId = patch.notebookId;
      let newEntities: TagEntity[] = [];
      if (patch.tagNames !== undefined) {
        const resolved = await resolveTags(patch.tagNames, key);
        body.tags = resolved.inputs;
        newEntities = resolved.newEntities;
      }
      const result = await apiFetch<{ note: NoteDTO }>(`/api/notes/${id}`, { method: "PATCH", body });
      commit({
        ...dataRef.current,
        notes: dataRef.current.notes.map((note) =>
          note.dto.id === id ? { dto: result.note, payload: nextPayload } : note,
        ),
        tags: [...dataRef.current.tags, ...newEntities],
      });
    },
    [commit, requireKey, resolveTags, user.id],
  );

  const trashNote = React.useCallback(
    async (id: string): Promise<void> => {
      requireKey();
      const result = await apiFetch<{ note: NoteDTO }>(`/api/notes/${id}`, { method: "DELETE" });
      commit({
        ...dataRef.current,
        notes: dataRef.current.notes.map((note) => (note.dto.id === id ? { ...note, dto: result.note } : note)),
      });
    },
    [commit, requireKey],
  );

  const restoreNote = React.useCallback(
    async (id: string): Promise<void> => {
      requireKey();
      const result = await apiFetch<{ note: NoteDTO }>(`/api/notes/${id}/restore`, { method: "POST" });
      commit({
        ...dataRef.current,
        notes: dataRef.current.notes.map((note) => (note.dto.id === id ? { ...note, dto: result.note } : note)),
      });
    },
    [commit, requireKey],
  );

  const purgeNote = React.useCallback(
    async (id: string): Promise<void> => {
      requireKey();
      await apiFetch(`/api/notes/${id}/purge`, { method: "DELETE" });
      const favorites = new Set(dataRef.current.favorites);
      favorites.delete(favoriteKey("note", id));
      commit({
        ...dataRef.current,
        notes: dataRef.current.notes.filter((note) => note.dto.id !== id),
        favorites,
      });
    },
    [commit, requireKey],
  );

  const createNotebook = React.useCallback(
    async (payload: NotebookPayload): Promise<string> => {
      const { key } = requireKey();
      const id = crypto.randomUUID();
      const encrypted = await encryptJson(payload, key, dataAad("notebook", user.id, id));
      const result = await apiFetch<{ notebook: NotebookDTO }>("/api/notebooks", {
        method: "POST",
        body: { id, payload: encrypted },
      });
      commit({
        ...dataRef.current,
        notebooks: [...dataRef.current.notebooks, { dto: result.notebook, payload }],
      });
      return id;
    },
    [commit, requireKey, user.id],
  );

  const updateNotebook = React.useCallback(
    async (id: string, payload: NotebookPayload): Promise<void> => {
      const { key } = requireKey();
      const encrypted = await encryptJson(payload, key, dataAad("notebook", user.id, id));
      const result = await apiFetch<{ notebook: NotebookDTO }>(`/api/notebooks/${id}`, {
        method: "PATCH",
        body: { payload: encrypted },
      });
      commit({
        ...dataRef.current,
        notebooks: dataRef.current.notebooks.map((notebook) =>
          notebook.dto.id === id ? { dto: result.notebook, payload } : notebook,
        ),
      });
    },
    [commit, requireKey, user.id],
  );

  const deleteNotebook = React.useCallback(
    async (id: string): Promise<void> => {
      requireKey();
      await apiFetch(`/api/notebooks/${id}`, { method: "DELETE" });
      commit({
        ...dataRef.current,
        notebooks: dataRef.current.notebooks.filter((notebook) => notebook.dto.id !== id),
        notes: dataRef.current.notes.map((note) =>
          note.dto.notebookId === id ? { ...note, dto: { ...note.dto, notebookId: null } } : note,
        ),
      });
    },
    [commit, requireKey],
  );

  const emptyTrash = React.useCallback(async (): Promise<{ items: number; notes: number }> => {
    requireKey();
    const result = await apiFetch<{ items: number; notes: number }>("/api/trash", { method: "DELETE" });
    const removedItems = new Set(dataRef.current.items.filter((i) => i.dto.deletedAt).map((i) => favoriteKey("item", i.dto.id)));
    const removedNotes = new Set(dataRef.current.notes.filter((n) => n.dto.deletedAt).map((n) => favoriteKey("note", n.dto.id)));
    const favorites = new Set(dataRef.current.favorites);
    for (const key of [...removedItems, ...removedNotes]) favorites.delete(key);
    commit({
      ...dataRef.current,
      items: dataRef.current.items.filter((item) => !item.dto.deletedAt),
      notes: dataRef.current.notes.filter((note) => !note.dto.deletedAt),
      favorites,
    });
    return result;
  }, [commit, requireKey]);

  const openItemDialog = React.useCallback((itemId: string | null, initialType?: ItemType) => {
    setItemDialog({ open: true, itemId, initialType: initialType ?? null });
  }, []);

  const closeItemDialog = React.useCallback(() => {
    setItemDialog({ open: false, itemId: null, initialType: null });
  }, []);

  const value = React.useMemo<VaultContextValue>(
    () => ({
      user,
      status,
      error,
      envelopes,
      policy,
      autoLockMinutes: policy.vaultAutoLockMinutes,
      activityRef,
      items: data.items,
      categories: data.categories,
      tags: data.tags,
      notes: data.notes,
      notebooks: data.notebooks,
      favorites: data.favorites,
      decryptionFailures,
      deviceAutoUnlockStatus,
      hasDeviceCredential,
      tryDeviceAutoUnlock,
      enrollCurrentDevice,
      refreshDeviceCredential,
      itemDialog,
      openItemDialog,
      closeItemDialog,
      unlock,
      lock,
      completeRecovery,
      changeMasterPassword,
      rotateRecoveryKey,
      refresh,
      createItem,
      updateItem,
      moveItem,
      duplicateItem,
      trashItem,
      restoreItem,
      purgeItem,
      getItemHistory,
      toggleFavorite,
      createCategory,
      updateCategory,
      deleteCategory,
      deleteTag,
      createNote,
      updateNote,
      trashNote,
      restoreNote,
      purgeNote,
      createNotebook,
      updateNotebook,
      deleteNotebook,
      emptyTrash,
    }),
    [
      user,
      status,
      error,
      envelopes,
      policy,
      data,
      decryptionFailures,
      deviceAutoUnlockStatus,
      hasDeviceCredential,
      tryDeviceAutoUnlock,
      enrollCurrentDevice,
      refreshDeviceCredential,
      itemDialog,
      openItemDialog,
      closeItemDialog,
      unlock,
      lock,
      completeRecovery,
      changeMasterPassword,
      rotateRecoveryKey,
      refresh,
      createItem,
      updateItem,
      moveItem,
      duplicateItem,
      trashItem,
      restoreItem,
      purgeItem,
      getItemHistory,
      toggleFavorite,
      createCategory,
      updateCategory,
      deleteCategory,
      deleteTag,
      createNote,
      updateNote,
      trashNote,
      restoreNote,
      purgeNote,
      createNotebook,
      updateNotebook,
      deleteNotebook,
      emptyTrash,
    ],
  );

  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
}
