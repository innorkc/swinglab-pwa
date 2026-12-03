/**
 * Local IndexedDB storage (swings metadata + video blobs) & settings in localStorage.
 * Reuses a single IDB connection and validates imported records against XSS/malformed payloads.
 */

const DB_NAME = 'swinglab_nasmo_db';
const DB_VERSION = 1;
const SETTINGS_KEY = 'swinglab_settings_v1';

const DEFAULT_SETTINGS = {
  gdriveClientId: '',
  gdriveFolder: 'SwingLab_NASMO',
  aiMode: 'proxy', // 'proxy' (invite code) or 'personal' (BYOK)
  proxyUrl: 'https://swinglab-ai-proxy.innorkc.workers.dev',
  accessCode: '',
  geminiKey: '',
  geminiModel: 'gemini-4-hydrogen',
  poseModel: 'heavy',
  analysisFps: 60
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

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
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
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { dbPromise = null; };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

/**
 * Sanitize an imported/synced swing record so untrusted JSON cannot inject dangerous fields.
 */
export function sanitizeSwingRecord(s) {
  if (!s || typeof s !== 'object') return null;
  const safeId = String(s.id || '').replace(/[^\w-]/g, '').slice(0, 64);
  if (!safeId || !Array.isArray(s.frames) || !s.metrics || typeof s.metrics !== 'object') {
    return null;
  }

  const cleanKeyframes = {};
  if (s.keyframes && typeof s.keyframes === 'object') {
    for (const k of ['address', 'top', 'impact', 'follow']) {
      const v = s.keyframes[k];
      if (typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) {
        cleanKeyframes[k] = v;
      }
    }
  }

  return {
    ...s,
    id: safeId,
    club: String(s.club || '아이언').slice(0, 40),
    ballFlight: String(s.ballFlight || '스트레이트').slice(0, 40),
    quality: ['good', 'normal', 'miss'].includes(s.quality) ? s.quality : 'normal',
    viewType: s.viewType === 'dtl' ? 'dtl' : 'face-on',
    handedness: s.handedness === 'left' ? 'left' : 'right',
    memo: String(s.memo || '').slice(0, 300),
    keyframes: cleanKeyframes,
    aiCoaching: typeof s.aiCoaching === 'string' ? s.aiCoaching.slice(0, 20000) : null
  };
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
  const swings = Array.isArray(parsed) ? parsed : parsed?.swings;
  if (!Array.isArray(swings)) throw new Error('올바른 SwingLab 백업 파일이 아닙니다.');
  let count = 0;
  for (const raw of swings) {
    const clean = sanitizeSwingRecord(raw);
    if (clean) {
      await saveSwingRecord(clean);
      count++;
    }
  }
  return count;
}
