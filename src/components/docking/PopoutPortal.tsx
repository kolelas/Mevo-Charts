import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownToLine, Monitor, X } from 'lucide-react';

interface PopoutPortalProps {
  title: string;
  onClose: () => void;
  onDockBack?: () => void;
  onFallbackToFloating?: () => void;
  children: React.ReactNode;
  width?: number;
  height?: number;
}

export const PopoutPortal: React.FC<PopoutPortalProps> = ({
  title,
  onClose,
  onDockBack,
  onFallbackToFloating,
  children,
  width = 1050,
  height = 700,
}) => {
  const [mountNode, setMountNode] = useState<HTMLDivElement | null>(null);
  const popoutWinRef = useRef<Window | null>(null);

  useEffect(() => {
    const screenLeft = window.screenLeft ?? window.screenX ?? 0;
    const screenTop = window.screenTop ?? window.screenY ?? 0;
    const screenW = window.innerWidth || 1280;
    const screenH = window.innerHeight || 800;
    const left = Math.max(20, screenLeft + Math.round((screenW - width) / 2));
    const top = Math.max(30, screenTop + Math.round((screenH - height) / 2));

    let popoutWin: Window | null = null;
    try {
      const windowName = `MevoPopout_${title.replace(/[^a-zA-Z0-9]/g, '_')}`;
      popoutWin = window.open(
        '',
        windowName,
        `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes`
      );
    } catch (err) {
      console.warn('[PopoutPortal] window.open failed:', err);
    }

    if (!popoutWin || popoutWin.closed || typeof popoutWin.closed === 'undefined') {
      onFallbackToFloating?.();
      return;
    }

    popoutWinRef.current = popoutWin;
    popoutWin.document.title = `${title} — MEVO Institutional Terminal`;

    // Copy stylesheet links and inline style elements
    try {
      document.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
        popoutWin!.document.head.appendChild(link.cloneNode(true));
      });
      document.querySelectorAll('style').forEach((styleEl) => {
        popoutWin!.document.head.appendChild(styleEl.cloneNode(true));
      });
    } catch (copyErr) {
      console.warn('[PopoutPortal] error copying styles:', copyErr);
    }

    // Set body styling
    popoutWin.document.body.style.margin = '0';
    popoutWin.document.body.style.padding = '0';
    popoutWin.document.body.style.background = '#0B0F19';
    popoutWin.document.body.style.color = '#F8FAFC';
    popoutWin.document.body.style.fontFamily = 'var(--font-primary, "Geist", -apple-system, BlinkMacSystemFont, sans-serif)';
    popoutWin.document.body.style.overflow = 'hidden';
    popoutWin.document.body.className = document.body.className;

    // Create target container
    const container = popoutWin.document.createElement('div');
    container.id = 'mevo-popout-root';
    container.style.width = '100vw';
    container.style.height = '100vh';
    container.style.display = 'flex';
    container.style.flexDirection = 'column';
    container.style.overflow = 'hidden';
    popoutWin.document.body.appendChild(container);

    setMountNode(container);

    const handleBeforeUnload = () => {
      onClose();
    };
    popoutWin.addEventListener('beforeunload', handleBeforeUnload);

    const timer = setInterval(() => {
      if (popoutWin && popoutWin.closed) {
        clearInterval(timer);
        onClose();
      }
    }, 1000);

    return () => {
      clearInterval(timer);
      if (popoutWin && !popoutWin.closed) {
        popoutWin.removeEventListener('beforeunload', handleBeforeUnload);
        popoutWin.close();
      }
    };
  }, [title, width, height, onClose, onFallbackToFloating]);

  if (!mountNode) return null;

  return createPortal(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: '#0B0F19',
        color: '#F8FAFC',
        overflow: 'hidden',
      }}
    >
      <header
        style={{
          height: 36,
          background: 'linear-gradient(180deg, #121826 0%, #0C101A 100%)',
          borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 12px',
          fontSize: 12,
          fontWeight: 600,
          color: '#E2E8F0',
          userSelect: 'none',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Monitor size={14} style={{ color: '#38BDF8' }} />
          <span>{title}</span>
          <span
            style={{
              fontSize: 10,
              padding: '1px 6px',
              borderRadius: 4,
              background: 'rgba(56, 189, 248, 0.15)',
              color: '#38BDF8',
              border: '1px solid rgba(56, 189, 248, 0.35)',
              fontWeight: 600,
              letterSpacing: '0.04em',
            }}
          >
            DETACHED SCREEN
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {onDockBack && (
            <button
              type="button"
              onClick={onDockBack}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                background: 'rgba(255, 255, 255, 0.08)',
                border: '1px solid rgba(255, 255, 255, 0.16)',
                color: '#FFFFFF',
                borderRadius: 4,
                padding: '4px 9px',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
              }}
              title="Dock back into main MEVO Terminal"
            >
              <ArrowDownToLine size={12} />
              <span>Dock to Terminal</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#94A3B8',
              cursor: 'pointer',
              padding: 4,
              display: 'flex',
              alignItems: 'center',
            }}
            title="Close"
          >
            <X size={15} />
          </button>
        </div>
      </header>

      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
        {children}
      </div>
    </div>,
    mountNode
  );
};
