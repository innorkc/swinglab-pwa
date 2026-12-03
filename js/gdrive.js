/**
 * Client-side Google Drive integration via Google Identity Services (OAuth2).
 * Uses the safe `drive.file` scope (access only to files/folder created by SwingLab).
 * Stores each swing inside a dedicated folder (default: SwingLab_NASMO).
 */

import { sanitizeSwingRecord } from './storage.js?v=101';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

let accessToken = null;
let tokenExpiresAt = 0;
let cachedFolderId = null;

export function isDriveConnected() {
  return Boolean(accessToken && Date.now() < tokenExpiresAt - 15000);
}

export function requestDriveAuth(clientId) {
  return new Promise((resolve, reject) => {
    if (!clientId || !clientId.trim()) {
      reject(new Error('설정 탭에서 Google OAuth Client ID를 먼저 입력해 주세요.'));
      return;
    }
    if (!window.google?.accounts?.oauth2) {
      reject(new Error('Google 로그인 스크립트가 아직 로드되지 않았습니다. 네트워크 상태를 확인해 주세요.'));
      return;
    }

    const tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId.trim(),
      scope: SCOPE,
      callback: (resp) => {
        if (resp.error) {
          reject(new Error(`Google 인증 실패: ${resp.error}`));
          return;
        }
        accessToken = resp.access_token;
        tokenExpiresAt = Date.now() + (Number(resp.expires_in) || 3500) * 1000;
        cachedFolderId = null;
        resolve(accessToken);
      }
    });

    tokenClient.requestAccessToken({ prompt: accessToken ? '' : 'consent' });
  });
}

async function driveFetch(url, options = {}) {
  if (!isDriveConnected()) {
    throw new Error('구글 드라이브 로그인이 만료되었거나 연결되지 않았습니다.');
  }
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Google Drive API 오류 (${res.status}): ${txt.slice(0, 180)}`);
  }
  return res;
}

export async function ensureSwingFolder(folderName = 'SwingLab_NASMO') {
  if (cachedFolderId) return cachedFolderId;

  const cleanFolder = String(folderName || 'SwingLab_NASMO').trim().slice(0, 80) || 'SwingLab_NASMO';
  const safeName = cleanFolder.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = encodeURIComponent(
    `mimeType='application/vnd.google-apps.folder' and name='${safeName}' and trashed=false`
  );
  const res = await driveFetch(`${DRIVE_API}/files?q=${q}&fields=files(id,name)&spaces=drive`);
  const data = await res.json();

  if (data.files && data.files.length > 0) {
    cachedFolderId = data.files[0].id;
    return cachedFolderId;
  }

  // Create dedicated folder
  const createRes = await driveFetch(`${DRIVE_API}/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: cleanFolder,
      mimeType: 'application/vnd.google-apps.folder'
    })
  });
  const created = await createRes.json();
  cachedFolderId = created.id;
  return cachedFolderId;
}

async function multipartUpload(metadata, contentBlob, existingFileId = null) {
  const boundary = '-------swinglab_' + Math.random().toString(36).slice(2);
  const metaPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${contentBlob.type || 'application/octet-stream'}\r\n\r\n`;
  const closeDelim = `\r\n--${boundary}--`;

  const body = new Blob([metaPart, contentBlob, closeDelim], {
    type: `multipart/related; boundary=${boundary}`
  });

  const url = existingFileId
    ? `${UPLOAD_API}/files/${existingFileId}?uploadType=multipart&fields=id,name`
    : `${UPLOAD_API}/files?uploadType=multipart&fields=id,name`;

  const res = await driveFetch(url, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body
  });
  return res.json();
}

/**
 * Upload a single swing (video + analysis JSON) to the dedicated Drive folder.
 */
export async function uploadSwingToDrive(record, videoBlob, folderName = 'SwingLab_NASMO', onLog) {
  const folderId = await ensureSwingFolder(folderName);

  let driveVideoId = record.driveVideoId || null;
  if (videoBlob && !driveVideoId) {
    onLog?.(`영상 업로드 중: ${record.club} (${record.ballFlight})...`);
    const vRes = await multipartUpload(
      {
        name: `swing_${record.id}.mp4`,
        parents: [folderId],
        mimeType: videoBlob.type || 'video/mp4'
      },
      videoBlob
    );
    driveVideoId = vRes.id;
  }

  const payload = {
    ...record,
    driveVideoId,
    syncedAt: Date.now()
  };

  onLog?.(`분석 데이터 저장 중: swing_${record.id}.json...`);
  const jsonBlob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  const jMeta = record.driveJsonId
    ? { name: `swing_${record.id}.json` }
    : { name: `swing_${record.id}.json`, parents: [folderId], mimeType: 'application/json' };

  const jRes = await multipartUpload(jMeta, jsonBlob, record.driveJsonId || null);

  return {
    driveJsonId: jRes.id,
    driveVideoId,
    syncedAt: payload.syncedAt
  };
}

/**
 * Two-way sync between local IndexedDB and the dedicated Google Drive folder.
 */
export async function syncAllWithDrive({
  folderName = 'SwingLab_NASMO',
  localSwings,
  getVideoBlob,
  saveSwingRecord,
  onLog
}) {
  const folderId = await ensureSwingFolder(folderName);
  let uploaded = 0;
  let downloaded = 0;

  // 1. Upload local swings that are not yet synced or updated locally
  for (const s of localSwings) {
    if (!s.driveJsonId || (s.updatedAt && s.updatedAt > (s.syncedAt || 0))) {
      const blob = await getVideoBlob(s.id);
      const syncInfo = await uploadSwingToDrive(s, blob, folderName, onLog);
      await saveSwingRecord({ ...s, ...syncInfo });
      uploaded++;
    }
  }

  // 2. List remote swing JSON files in the folder
  const safeFolderId = String(folderId).replace(/[^\w-]/g, '');
  const q = encodeURIComponent(
    `'${safeFolderId}' in parents and mimeType='application/json' and trashed=false`
  );
  const listRes = await driveFetch(`${DRIVE_API}/files?q=${q}&fields=files(id,name,modifiedTime)&pageSize=100`);
  const listData = await listRes.json();
  const remoteFiles = (listData.files || []).filter((f) => f.name.startsWith('swing_'));

  const localMap = new Map(localSwings.map((s) => [s.id, s]));

  for (const rf of remoteFiles) {
    const id = rf.name.replace(/^swing_/, '').replace(/\.json$/, '');
    if (!localMap.has(id)) {
      onLog?.(`Drive에서 스윙 불러오는 중: ${rf.name}...`);
      const fileRes = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(rf.id)}?alt=media`);
      const rawRecord = await fileRes.json();
      const cleanRecord = sanitizeSwingRecord(rawRecord);
      if (cleanRecord) {
        cleanRecord.driveJsonId = rf.id;
        await saveSwingRecord(cleanRecord);
        downloaded++;
      }
    }
  }

  onLog?.(`동기화 완료! (업로드 ${uploaded}건, 불러오기 ${downloaded}건)`);
  return { uploaded, downloaded };
}

/**
 * Download a swing video blob on demand from Google Drive (for playback on another device).
 */
export async function downloadVideoFromDrive(driveVideoId) {
  const res = await driveFetch(`${DRIVE_API}/files/${driveVideoId}?alt=media`);
  return res.blob();
}
