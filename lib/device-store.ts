const DB_NAME = "aegis-trusted-devices";
const DB_VERSION = 1;
const STORE_NAME = "credentials";

export type LocalDeviceCredential = {
  key: string;
  userId: string;
  deviceId: string;
  vaultId: string;
  name: string;
  publicKey: string;
  signingKey: CryptoKey;
  unlockKey: CryptoKey;
  createdAt: string;
};

let dbPromise: Promise<IDBDatabase> | null = null;

export function isTrustedDeviceSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof indexedDB !== "undefined" &&
    typeof globalThis.crypto !== "undefined" &&
    Boolean(globalThis.crypto.subtle)
  );
}

function openDb(): Promise<IDBDatabase> {
  if (!isTrustedDeviceSupported()) return Promise.reject(new Error("Браузер не поддерживает локальное хранилище ключей устройства"));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        dbPromise = null;
        reject(request.error ?? new Error("Не удалось открыть хранилище ключей устройства"));
      };
      request.onblocked = () => {
        dbPromise = null;
        reject(new Error("Хранилище ключей устройства заблокировано другим окном"));
      };
    });
  }
  return dbPromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Ошибка локального хранилища устройства"));
  });
}

export async function getDeviceCredential(userId: string): Promise<LocalDeviceCredential | null> {
  if (!isTrustedDeviceSupported()) return null;
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, "readonly");
  const result = await requestResult<LocalDeviceCredential | undefined>(
    tx.objectStore(STORE_NAME).get(userId) as IDBRequest<LocalDeviceCredential | undefined>,
  );
  return result && result.deviceId ? result : null;
}

export async function saveDeviceCredential(credential: Omit<LocalDeviceCredential, "key">): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, "readwrite");
  await requestResult(tx.objectStore(STORE_NAME).put({ ...credential, key: credential.userId }));
}

export async function deleteDeviceCredential(userId: string): Promise<void> {
  if (!isTrustedDeviceSupported()) return;
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, "readwrite");
  await requestResult(tx.objectStore(STORE_NAME).delete(userId));
}
