import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;

export const AUDIT_DRIVE_FOLDER_NAME = 'MEVO_Charts_Live_Application_Audit';

export interface AuditFileSpec {
  url: string;
  name: string;
  mimeType: string;
  expectedBytes: number;
  label: string;
}

export const AUDIT_FILES: AuditFileSpec[] = [
  {
    url: '/MEVO_Charts_Live_Application_Audit.zip',
    name: 'MEVO_Charts_Live_Application_Audit.zip',
    mimeType: 'application/zip',
    expectedBytes: 36_312_310,
    label: '80 live screenshots + index (ZIP)',
  },
  {
    url: '/MEVO_Charts_Screenshot_Index.md',
    name: 'MEVO_Charts_Screenshot_Index.md',
    mimeType: 'text/markdown',
    expectedBytes: 16_161,
    label: 'Screenshot index (Markdown)',
  },
];

export interface UploadedDriveFile {
  id: string;
  name: string;
  webViewLink: string;
  size?: string;
}

export interface DriveUploadResult {
  folder: UploadedDriveFile;
  files: UploadedDriveFile[];
}

export interface DriveUploadProgress {
  stage: 'downloading' | 'folder' | 'uploading' | 'done';
  fileName: string;
  fileIndex: number;
  totalFiles: number;
  loadedBytes: number;
  totalBytes: number;
  percent: number;
}

export class DriveApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
  }
}

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of DRIVE_SCOPES) {
  provider.addScope(scope);
}

let isSigningIn = false;
// Keep the OAuth access token strictly in memory — never in localStorage/sessionStorage.
let cachedAccessToken: string | null = null;

export const initDriveAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
};

export const googleDriveSignIn = async (): Promise<{
  user: User;
  accessToken: string;
}> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive access token from sign-in.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const getDriveAccessToken = (): string | null => cachedAccessToken;

export const clearDriveAccessToken = (): void => {
  cachedAccessToken = null;
};

export const googleDriveSignOut = async (): Promise<void> => {
  cachedAccessToken = null;
  await auth.signOut();
};

async function createDriveFolder(
  accessToken: string,
  name: string
): Promise<UploadedDriveFile> {
  const res = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new DriveApiError(
      errText
        ? `Failed to create Drive folder (${res.status}): ${errText.slice(0, 180)}`
        : `Failed to create Drive folder (HTTP ${res.status})`,
      res.status
    );
  }

  const data = (await res.json()) as Partial<UploadedDriveFile>;
  if (!data.id) {
    throw new DriveApiError('Drive did not return a folder ID.', 500);
  }
  return {
    id: data.id,
    name: data.name || name,
    webViewLink:
      data.webViewLink || `https://drive.google.com/drive/folders/${data.id}`,
  };
}

async function fetchLocalAuditBlob(file: AuditFileSpec): Promise<Blob> {
  const res = await fetch(file.url, { cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`Could not load ${file.name} from app server (HTTP ${res.status}).`);
  }
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    throw new Error(
      `${file.name} returned an HTML page instead of the file. Restart the app server and try again.`
    );
  }
  const blob = await res.blob();
  if (blob.size === 0) {
    throw new Error(`${file.name} is empty.`);
  }
  return blob;
}

function uploadBlobResumable(
  sessionUrl: string,
  blob: Blob,
  mimeType: string,
  onProgress: (loaded: number, total: number) => void,
  signal?: AbortSignal
): Promise<UploadedDriveFile> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', sessionUrl, true);
    xhr.setRequestHeader('Content-Type', mimeType);

    const onAbort = () => xhr.abort();
    if (signal) {
      if (signal.aborted) {
        reject(new DOMException('Upload cancelled', 'AbortError'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.upload.onprogress = (ev) => {
      const total = ev.lengthComputable && ev.total > 0 ? ev.total : blob.size;
      onProgress(ev.loaded, total);
    };

    xhr.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText) as Partial<UploadedDriveFile>;
          if (!parsed.id) {
            reject(new DriveApiError('Drive upload completed without a file ID.', 500));
            return;
          }
          resolve({
            id: parsed.id,
            name: parsed.name || 'Uploaded file',
            webViewLink:
              parsed.webViewLink || `https://drive.google.com/file/d/${parsed.id}/view`,
            size: parsed.size,
          });
        } catch {
          reject(new DriveApiError('Could not parse Google Drive upload response.', 500));
        }
      } else {
        reject(
          new DriveApiError(
            `Google Drive upload failed (HTTP ${xhr.status}).`,
            xhr.status
          )
        );
      }
    };

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new DriveApiError('Network error while uploading to Google Drive.', 0));
    };

    xhr.onabort = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new DOMException('Upload cancelled', 'AbortError'));
    };

    xhr.send(blob);
  });
}

async function uploadSingleFileToDrive(
  accessToken: string,
  folderId: string,
  file: AuditFileSpec,
  blob: Blob,
  onProgress: (loaded: number, total: number) => void,
  signal?: AbortSignal
): Promise<UploadedDriveFile> {
  const initRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,webViewLink,size',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': file.mimeType,
        'X-Upload-Content-Length': String(blob.size),
      },
      body: JSON.stringify({
        name: file.name,
        mimeType: file.mimeType,
        parents: [folderId],
      }),
      signal,
    }
  );

  if (!initRes.ok) {
    const errText = await initRes.text().catch(() => '');
    throw new DriveApiError(
      errText
        ? `Could not start Drive upload for ${file.name} (${initRes.status}): ${errText.slice(0, 180)}`
        : `Could not start Drive upload for ${file.name} (HTTP ${initRes.status})`,
      initRes.status
    );
  }

  const sessionUrl = initRes.headers.get('Location');
  if (!sessionUrl) {
    throw new DriveApiError(
      'Google Drive did not return a resumable upload session URL.',
      500
    );
  }

  return uploadBlobResumable(sessionUrl, blob, file.mimeType, onProgress, signal);
}

export async function uploadAuditPackageToDrive(
  accessToken: string,
  onProgress?: (progress: DriveUploadProgress) => void,
  signal?: AbortSignal
): Promise<DriveUploadResult> {
  const totalFiles = AUDIT_FILES.length;
  const blobs: Blob[] = [];

  for (let i = 0; i < totalFiles; i++) {
    const spec = AUDIT_FILES[i];
    onProgress?.({
      stage: 'downloading',
      fileName: spec.name,
      fileIndex: i + 1,
      totalFiles,
      loadedBytes: 0,
      totalBytes: spec.expectedBytes,
      percent: 0,
    });
    const blob = await fetchLocalAuditBlob(spec);
    blobs.push(blob);
  }

  onProgress?.({
    stage: 'folder',
    fileName: AUDIT_DRIVE_FOLDER_NAME,
    fileIndex: 0,
    totalFiles,
    loadedBytes: 0,
    totalBytes: 0,
    percent: 0,
  });

  const folder = await createDriveFolder(accessToken, AUDIT_DRIVE_FOLDER_NAME);
  const uploaded: UploadedDriveFile[] = [];

  for (let i = 0; i < totalFiles; i++) {
    const spec = AUDIT_FILES[i];
    const blob = blobs[i];
    onProgress?.({
      stage: 'uploading',
      fileName: spec.name,
      fileIndex: i + 1,
      totalFiles,
      loadedBytes: 0,
      totalBytes: blob.size,
      percent: 0,
    });

    const result = await uploadSingleFileToDrive(
      accessToken,
      folder.id,
      spec,
      blob,
      (loaded, total) => {
        onProgress?.({
          stage: 'uploading',
          fileName: spec.name,
          fileIndex: i + 1,
          totalFiles,
          loadedBytes: loaded,
          totalBytes: total,
          percent: total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0,
        });
      },
      signal
    );
    uploaded.push(result);
  }

  onProgress?.({
    stage: 'done',
    fileName: AUDIT_DRIVE_FOLDER_NAME,
    fileIndex: totalFiles,
    totalFiles,
    loadedBytes: 1,
    totalBytes: 1,
    percent: 100,
  });

  return { folder, files: uploaded };
}
