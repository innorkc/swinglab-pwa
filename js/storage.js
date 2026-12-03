/**
 * Local IndexedDB storage (swings metadata + video blobs) & settings in localStorage.
 */

const DB_NAME = 'swinglab_nasmo_db';
const DB_VERSION = 1;
const SETTINGS_KEY = 'swinglab_settings_v1';

const DEFAULT_SETTINGS = {
  gdriveClientId: '',
  gdriveFolder: 'SwingLab_NASMO',
  geminiKey: '',
  geminiModel: 'gemini-3-flash-preview',
  poseModel: 'full',
  analysisFps: 20
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return { ...DEFAULT_SETTINGS, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(partial) {
  const next = { ...loadSettings(), ...partial };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('swings')) {
        const store = db.createObjectStore('swings', { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('videos')) {
        db.createObjectStore('videos', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveSwingRecord(record, videoBlob = null) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const stores = videoBlob ? ['swings', 'videos'] : ['swings'];
    const tx = db.transaction(stores, 'readwrite');
    tx.objectStore('swings').put(record);
    if (videoBlob) {
      tx.objectStore('videos').put({
        id: record.id,
        blob: videoBlob,
        mimeType: videoBlob.type || 'video/mp4',
        fileName: record.fileName || `swing_${record.id}.mp4`
      });
    }
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllSwings() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('swings', 'readonly');
    const req = tx.objectStore('swings').getAll();
    req.onsuccess = () => {
      const list = req.result || [];
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getSwingById(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('swings', 'readonly');
    const req = tx.objectStore('swings').get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function getVideoBlob(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('videos', 'readonly');
    const req = tx.objectStore('videos').get(id);
    req.onsuccess = () => resolve(req.result?.blob || null);
    req.onerror = () => reject(req.error);
  });
}

export async function saveVideoBlob(id, blob, fileName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('videos', 'readwrite');
    tx.objectStore('videos').put({
      id,
      blob,
      mimeType: blob.type || 'video/mp4',
      fileName: fileName || `swing_${id}.mp4`
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteSwing(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['swings', 'videos'], 'readwrite');
    tx.objectStore('swings').delete(id);
    tx.objectStore('videos').delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function exportAllSwingsJson() {
  const swings = await getAllSwings();
  return JSON.stringify(
    { app: 'SwingLab', version: 1, exportedAt: new Date().toISOString(), swings },
    null,
    2
  );
}

export async function importSwingsJson(jsonText) {
  const parsed = JSON.parse(jsonText);
  const swings = Array.isArray(parsed) ? parsed : parsed.swings;
  if (!Array.isArray(swings)) throw new Error('올바른 SwingLab 백업 파일이 아닙니다.');
  let count = 0;
  for (const s of swings) {
    if (s && s.id) {
      await saveSwingRecord(s);
      count++;
    }
  }
  return count;
}
