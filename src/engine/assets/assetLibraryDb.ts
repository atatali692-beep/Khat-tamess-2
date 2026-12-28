import type { AssetSlotId, AssetSourceId } from './discoveryTypes';

export interface SavedLibraryAsset {
  id: string;
  name: string;
  source: AssetSourceId;
  sourceUrl: string;
  author: string;
  licenseLabel: string;
  licenseSlug: string;
  commercialAllowed: boolean;
  attributionRequired: boolean;
  attributionText: string;
  thumbnailUrl: string;
  glbBuffer: ArrayBuffer;
  byteSize: number;
  triangles: number;
  hasPbrMaps: boolean;
  assignedUnitType?: AssetSlotId;
  savedAt: number;
}

export type SavedLibraryAssetMeta = Omit<SavedLibraryAsset, 'glbBuffer'>;

const DB_NAME = 'khat_nar_free_asset_library_v1';
const DB_VERSION = 1;
const STORE_ASSETS = 'assets';
const STORE_BINDINGS = 'unit_bindings';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        db.createObjectStore(STORE_ASSETS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BINDINGS)) {
        db.createObjectStore(STORE_BINDINGS, { keyPath: 'unitType' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('تعذر فتح قاعدة بيانات مكتبة الأصول (IndexedDB)'));
  });
}

function runTx<T>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  action: (tx: IDBTransaction) => IDBRequest<T>
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const req = action(tx);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB transaction failed'));
  });
}

export async function saveAssetToLibrary(
  asset: SavedLibraryAsset,
  bindToUnit?: AssetSlotId
): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_ASSETS, STORE_BINDINGS], 'readwrite');
      const assetStore = tx.objectStore(STORE_ASSETS);
      const bindStore = tx.objectStore(STORE_BINDINGS);
      const copy: SavedLibraryAsset = {
        ...asset,
        assignedUnitType: bindToUnit ?? asset.assignedUnitType,
      };
      assetStore.put(copy);
      if (bindToUnit) {
        bindStore.put({ unitType: bindToUnit, assetId: asset.id, updatedAt: Date.now() });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('تعذر حفظ النموذج في المكتبة المحلية'));
    });
  } finally {
    db.close();
  }
}

export async function bindAssetToUnit(assetId: string, unitType: AssetSlotId): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_BINDINGS], 'readwrite');
      tx.objectStore(STORE_BINDINGS).put({ unitType, assetId, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('تعذر ربط النموذج بالفئة'));
    });
  } finally {
    db.close();
  }
}

export async function unbindUnit(unitType: AssetSlotId): Promise<void> {
  const db = await openDb();
  try {
    await runTx(db, [STORE_BINDINGS], 'readwrite', (tx) =>
      tx.objectStore(STORE_BINDINGS).delete(unitType)
    );
  } finally {
    db.close();
  }
}

export async function getAssetById(id: string): Promise<SavedLibraryAsset | null> {
  const db = await openDb();
  try {
    const res = await runTx<SavedLibraryAsset | undefined>(db, [STORE_ASSETS], 'readonly', (tx) =>
      tx.objectStore(STORE_ASSETS).get(id)
    );
    return res ?? null;
  } finally {
    db.close();
  }
}

export async function listLibraryAssetMetas(): Promise<SavedLibraryAssetMeta[]> {
  const db = await openDb();
  try {
    const all = await runTx<SavedLibraryAsset[]>(db, [STORE_ASSETS], 'readonly', (tx) =>
      tx.objectStore(STORE_ASSETS).getAll()
    );
    return (all || [])
      .map(({ glbBuffer: _drop, ...meta }) => meta)
      .sort((a, b) => b.savedAt - a.savedAt);
  } finally {
    db.close();
  }
}

export async function getUnitBindingsMap(): Promise<Partial<Record<AssetSlotId, string>>> {
  const db = await openDb();
  try {
    const rows = await runTx<{ unitType: AssetSlotId; assetId: string }[]>(
      db,
      [STORE_BINDINGS],
      'readonly',
      (tx) => tx.objectStore(STORE_BINDINGS).getAll()
    );
    const out: Partial<Record<AssetSlotId, string>> = {};
    for (const r of rows || []) {
      out[r.unitType] = r.assetId;
    }
    return out;
  } finally {
    db.close();
  }
}

export async function getBoundAssetsForEngine(): Promise<
  { unitType: AssetSlotId; asset: SavedLibraryAsset }[]
> {
  const db = await openDb();
  try {
    const bindings = await runTx<{ unitType: AssetSlotId; assetId: string }[]>(
      db,
      [STORE_BINDINGS],
      'readonly',
      (tx) => tx.objectStore(STORE_BINDINGS).getAll()
    );
    const results: { unitType: AssetSlotId; asset: SavedLibraryAsset }[] = [];
    for (const b of bindings || []) {
      const asset = await runTx<SavedLibraryAsset | undefined>(
        db,
        [STORE_ASSETS],
        'readonly',
        (tx) => tx.objectStore(STORE_ASSETS).get(b.assetId)
      );
      if (asset && asset.glbBuffer && asset.glbBuffer.byteLength > 0) {
        results.push({ unitType: b.unitType, asset });
      }
    }
    return results;
  } finally {
    db.close();
  }
}

export async function deleteAssetFromLibrary(id: string): Promise<void> {
  const db = await openDb();
  try {
    const bindings = await runTx<{ unitType: AssetSlotId; assetId: string }[]>(
      db,
      [STORE_BINDINGS],
      'readonly',
      (tx) => tx.objectStore(STORE_BINDINGS).getAll()
    );
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_ASSETS, STORE_BINDINGS], 'readwrite');
      tx.objectStore(STORE_ASSETS).delete(id);
      const bindStore = tx.objectStore(STORE_BINDINGS);
      for (const b of bindings || []) {
        if (b.assetId === id) bindStore.delete(b.unitType);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('تعذر حذف النموذج من المكتبة'));
    });
  } finally {
    db.close();
  }
}
