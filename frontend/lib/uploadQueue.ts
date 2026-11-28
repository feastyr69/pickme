export type StoredUpload = {
  key: string;
  userId: string;
  groupId: string;
  id: string;
  name: string;
  file?: File;
  photoId: string;
  state: "queued" | "uploading" | "processing" | "error";
  message?: string;
};

const databaseName = "pickme-upload-queue";
const storeName = "uploads";

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("Browser storage is unavailable"));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(storeName)) {
        database.createObjectStore(storeName, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open browser storage"));
    request.onblocked = () => reject(new Error("Browser storage is busy"));
  });
}

function useStore<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDatabase().then(
    (database) =>
      new Promise<T>((resolve, reject) => {
        const transaction = database.transaction(storeName, mode);
        const request = operation(transaction.objectStore(storeName));
        let result!: T;
        request.onsuccess = () => {
          result = request.result;
        };
        request.onerror = () =>
          reject(request.error ?? new Error("Browser storage request failed"));
        transaction.onabort = () => {
          database.close();
          reject(transaction.error ?? new Error("Browser storage transaction failed"));
        };
        transaction.oncomplete = () => {
          database.close();
          resolve(result);
        };
        transaction.onerror = () =>
          reject(transaction.error ?? new Error("Browser storage transaction failed"));
      }),
    (error: unknown) => Promise.reject(error),
  );
}

export function saveUpload(upload: StoredUpload): Promise<IDBValidKey> {
  return useStore("readwrite", (store) => store.put(upload));
}

export function loadUploads(userId: string, groupId: string): Promise<StoredUpload[]> {
  return useStore("readonly", (store) => store.getAll()).then((uploads) =>
    (uploads as StoredUpload[]).filter(
      (upload) => upload.userId === userId && upload.groupId === groupId,
    ),
  );
}

export function removeUpload(key: string): Promise<undefined> {
  return useStore("readwrite", (store) => store.delete(key));
}
