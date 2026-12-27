import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  CloudUpload,
  Download,
  ExternalLink,
  FileArchive,
  FileText,
  FolderOpen,
  Loader2,
  LogOut,
  X,
} from 'lucide-react';
import {
  AUDIT_DRIVE_FOLDER_NAME,
  AUDIT_FILES,
  DriveApiError,
  type DriveUploadProgress,
  type DriveUploadResult,
  clearDriveAccessToken,
  googleDriveSignIn,
  googleDriveSignOut,
  initDriveAuth,
  uploadAuditPackageToDrive,
} from '../engine/googleDriveAuth';

interface GoogleDriveAuditModalProps {
  open: boolean;
  onClose: () => void;
  onToast?: (msg: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export const GoogleDriveAuditModal: React.FC<GoogleDriveAuditModalProps> = ({
  open,
  onClose,
  onToast,
}) => {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState<DriveUploadProgress | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<DriveUploadResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    setIsCheckingAuth(true);
    const unsub = initDriveAuth(
      (signedInUser, token) => {
        setUser(signedInUser);
        setAccessToken(token);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setAccessToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
    return () => {
      unsub();
    };
  }, [open]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  const handleSignIn = async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    setUploadError(null);
    try {
      const res = await googleDriveSignIn();
      setUser(res.user);
      setAccessToken(res.accessToken);
      setNeedsAuth(false);
    } catch {
      setAuthNotice('Sign-in was cancelled or blocked. Please allow pop-ups and try again.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    abortRef.current?.abort();
    await googleDriveSignOut();
    setUser(null);
    setAccessToken(null);
    setNeedsAuth(true);
    setUploadResult(null);
    setUploadError(null);
    setProgress(null);
  };

  const handleUpload = async () => {
    if (!accessToken) {
      setNeedsAuth(true);
      setAuthNotice('Please sign in with Google to continue.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsUploading(true);
    setUploadError(null);
    setUploadResult(null);
    setProgress(null);

    try {
      const result = await uploadAuditPackageToDrive(
        accessToken,
        (p) => setProgress(p),
        controller.signal
      );
      setUploadResult(result);
      onToast?.('Sent audit ZIP and index to Google Drive');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setUploadError('Upload cancelled.');
      } else if (err instanceof DriveApiError && err.status === 401) {
        clearDriveAccessToken();
        setAccessToken(null);
        setNeedsAuth(true);
        setAuthNotice('Your Google Drive session expired. Please sign in again.');
      } else {
        setUploadError(
          err instanceof Error ? err.message : 'Failed to upload files to Google Drive.'
        );
      }
    } finally {
      setIsUploading(false);
      abortRef.current = null;
    }
  };

  const handleClose = () => {
    if (isUploading) {
      abortRef.current?.abort();
    }
    onClose();
  };

  return (
    <div
      className="modal-bg open"
      role="dialog"
      aria-modal="true"
      aria-label="Send Audit Files to Google Drive"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isUploading) handleClose();
      }}
    >
      <div className="modal w-full max-w-[490px] overflow-hidden rounded-lg border border-white/10 bg-[#0F101B] text-[#F0F2F5] shadow-2xl">
        <div className="modal-hdr flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <CloudUpload size={16} className="text-[#818CF8]" />
            <h3 className="m-0 text-[13.5px] font-semibold">Send Audit Files to Google Drive</h3>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Google Drive dialog"
            className="rounded p-1 text-[#A9AFB8] hover:bg-white/10 hover:text-white"
          >
            <X size={15} />
          </button>
        </div>

        <div className="space-y-4 p-4 text-[12.5px] leading-relaxed">
          {/* File Summary */}
          <div className="rounded-md border border-white/10 bg-[#141522] p-3">
            <div className="mb-2 flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-[#A9AFB8]">
              <span>Files to upload</span>
              <span className="font-mono normal-case text-[#7B818C]">
                Folder: {AUDIT_DRIVE_FOLDER_NAME}
              </span>
            </div>
            <div className="space-y-2">
              {AUDIT_FILES.map((file) => (
                <div
                  key={file.name}
                  className="flex items-center justify-between gap-2 rounded border border-white/[0.06] bg-[#0D0E17] px-2.5 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {file.name.endsWith('.zip') ? (
                      <FileArchive size={15} className="shrink-0 text-[#F59E0B]" />
                    ) : (
                      <FileText size={15} className="shrink-0 text-[#2EC4B6]" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate font-mono text-[11.5px] text-[#F0F2F5]">
                        {file.name}
                      </div>
                      <div className="text-[11px] text-[#7B818C]">
                        {file.label} · {formatBytes(file.expectedBytes)}
                      </div>
                    </div>
                  </div>
                  <a
                    href={file.url}
                    download={file.name}
                    title={`Download ${file.name}`}
                    className="shrink-0 rounded border border-white/10 p-1.5 text-[#A9AFB8] hover:bg-white/10 hover:text-white"
                  >
                    <Download size={13} />
                  </a>
                </div>
              ))}
            </div>
          </div>

          {isCheckingAuth ? (
            <div className="flex items-center justify-center gap-2 py-6 text-[#A9AFB8]">
              <Loader2 size={16} className="animate-spin" />
              <span>Checking Google connection…</span>
            </div>
          ) : needsAuth ? (
            <div className="space-y-3 rounded-md border border-white/10 bg-[#12131E] p-4 text-center">
              <p className="m-0 text-[12px] text-[#A9AFB8]">
                Connect your Google account to save these two files into a new{' '}
                <strong className="text-[#F0F2F5]">{AUDIT_DRIVE_FOLDER_NAME}</strong> folder in
                your Google Drive. This app only accesses files it creates.
              </p>

              {authNotice && (
                <div className="rounded border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-200">
                  {authNotice}
                </div>
              )}

              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  onClick={handleSignIn}
                  disabled={isSigningIn}
                  className="inline-flex h-10 items-center gap-3 rounded-full border border-[#747775] bg-white px-4 text-[13px] font-medium text-[#1f1f1f] shadow-sm transition hover:bg-[#f8f9fa] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    className="block h-[18px] w-[18px] shrink-0"
                    aria-hidden="true"
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                  <span>{isSigningIn ? 'Signing in…' : 'Sign in with Google'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-md border border-white/10 bg-[#12131E] px-3 py-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-[#7B818C]">Connected as</div>
                  <div className="truncate font-medium text-[#F0F2F5]">
                    {user?.email || user?.displayName || 'Google Account'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={isUploading}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-white/10 px-2 py-1 text-[11px] text-[#A9AFB8] hover:bg-white/10 hover:text-white disabled:opacity-50"
                >
                  <LogOut size={12} />
                  <span>Sign out</span>
                </button>
              </div>

              {isUploading && progress && (
                <div className="space-y-2 rounded-md border border-[#818CF8]/30 bg-[#818CF8]/10 p-3">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="flex items-center gap-2 text-[#F0F2F5]">
                      <Loader2 size={13} className="animate-spin text-[#818CF8]" />
                      {progress.stage === 'downloading' && `Preparing ${progress.fileName}…`}
                      {progress.stage === 'folder' && `Creating Drive folder…`}
                      {progress.stage === 'uploading' &&
                        `Uploading ${progress.fileIndex}/${progress.totalFiles}: ${progress.fileName}`}
                      {progress.stage === 'done' && 'Complete'}
                    </span>
                    {progress.stage === 'uploading' && (
                      <span className="font-mono text-[#A9AFB8]">{progress.percent}%</span>
                    )}
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-[#6366F1] transition-all duration-150"
                      style={{
                        width: `${
                          progress.stage === 'uploading'
                            ? progress.percent
                            : progress.stage === 'folder'
                              ? 10
                              : progress.stage === 'done'
                                ? 100
                                : 5
                        }%`,
                      }}
                    />
                  </div>
                  {progress.stage === 'uploading' && progress.totalBytes > 0 && (
                    <div className="font-mono text-[10.5px] text-[#A9AFB8]">
                      {formatBytes(progress.loadedBytes)} / {formatBytes(progress.totalBytes)}
                    </div>
                  )}
                </div>
              )}

              {uploadError && (
                <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">
                  {uploadError}
                </div>
              )}

              {uploadResult && (
                <div className="space-y-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3">
                  <div className="flex items-center gap-2 font-medium text-emerald-300">
                    <CheckCircle2 size={15} />
                    <span>Uploaded to Google Drive</span>
                  </div>
                  <div className="space-y-1.5 pt-1 text-[11.5px]">
                    <a
                      href={uploadResult.folder.webViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between rounded border border-emerald-500/20 bg-black/20 px-2.5 py-1.5 text-emerald-100 hover:bg-emerald-500/20"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <FolderOpen size={14} className="shrink-0 text-emerald-300" />
                        <span className="truncate font-mono">{uploadResult.folder.name}</span>
                      </span>
                      <ExternalLink size={12} className="shrink-0 opacity-80" />
                    </a>
                    {uploadResult.files.map((f) => (
                      <a
                        key={f.id}
                        href={f.webViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between rounded border border-white/10 bg-black/20 px-2.5 py-1.5 text-[#F0F2F5] hover:bg-white/10"
                      >
                        <span className="truncate font-mono text-[11px]">{f.name}</span>
                        <ExternalLink size={12} className="shrink-0 opacity-70" />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {!uploadResult && (
                <p className="m-0 text-[11.5px] text-[#A9AFB8]">
                  This will create a new folder named{' '}
                  <strong className="text-[#F0F2F5]">{AUDIT_DRIVE_FOLDER_NAME}</strong> and upload
                  the 2 files above into your Google Drive.
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleClose}
                  className="rounded border border-white/15 px-3 py-1.5 text-[12px] text-[#F0F2F5] hover:bg-white/10"
                >
                  {isUploading ? 'Cancel' : uploadResult ? 'Done' : 'Cancel'}
                </button>
                {!uploadResult && (
                  <button
                    type="button"
                    onClick={handleUpload}
                    disabled={isUploading}
                    className="inline-flex items-center gap-1.5 rounded border border-indigo-400/40 bg-[#4F46E5] px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-[#6366F1] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <CloudUpload size={13} />
                    <span>{isUploading ? 'Uploading…' : 'Send 2 Files to Google Drive'}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
