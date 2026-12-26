import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Maximize2,
  Minimize2,
  Monitor,
  Move,
  X,
} from 'lucide-react';

interface UndockedWindowProps {
  id: string;
  title: string;
  onClose: () => void;
  onDockBack?: () => void;
  onPopoutToScreen?: () => void;
  children: React.ReactNode;
  defaultWidth?: number;
  defaultHeight?: number;
  minWidth?: number;
  minHeight?: number;
}

export const UndockedWindow: React.FC<UndockedWindowProps> = ({
  id,
  title,
  onClose,
  onDockBack,
  onPopoutToScreen,
  children,
  defaultWidth = 850,
  defaultHeight = 550,
  minWidth = 360,
  minHeight = 260,
}) => {
  const storageKey = `mevo_undocked_pos_${id}`;

  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          return {
            x: Math.max(10, Math.min(window.innerWidth - 120, parsed.x)),
            y: Math.max(40, Math.min(window.innerHeight - 80, parsed.y)),
          };
        }
      }
    } catch {
      // ignore
    }
    const defaultX = Math.max(20, Math.round((window.innerWidth - defaultWidth) / 2));
    const defaultY = Math.max(50, Math.round((window.innerHeight - defaultHeight) / 2));
    return { x: defaultX, y: defaultY };
  });

  const [size, setSize] = useState<{ w: number; h: number }>(() => {
    try {
      const saved = localStorage.getItem(`${storageKey}_size`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.w === 'number' && typeof parsed.h === 'number') {
          return {
            w: Math.max(minWidth, Math.min(window.innerWidth - 20, parsed.w)),
            h: Math.max(minHeight, Math.min(window.innerHeight - 60, parsed.h)),
          };
        }
      }
    } catch {
      // ignore
    }
    return {
      w: Math.min(window.innerWidth - 30, defaultWidth),
      h: Math.min(window.innerHeight - 80, defaultHeight),
    };
  });

  const [isMaximized, setIsMaximized] = useState(false);
  const [preMaxState, setPreMaxState] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const dragStartRef = useRef<{ startX: number; startY: number; initX: number; initY: number } | null>(null);
  const resizeStartRef = useRef<{ startX: number; startY: number; initW: number; initH: number } | null>(null);

  // Contain on window resize
  useEffect(() => {
    const handleResize = () => {
      setPos((p) => ({
        x: Math.max(10, Math.min(window.innerWidth - 80, p.x)),
        y: Math.max(40, Math.min(window.innerHeight - 60, p.y)),
      }));
      setSize((s) => ({
        w: Math.max(minWidth, Math.min(window.innerWidth - 20, s.w)),
        h: Math.max(minHeight, Math.min(window.innerHeight - 60, s.h)),
      }));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [minWidth, minHeight]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isMaximized || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;

    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initX: pos.x,
      initY: pos.y,
    };

    const handlePointerMove = (ev: PointerEvent) => {
      if (!dragStartRef.current) return;
      const dx = ev.clientX - dragStartRef.current.startX;
      const dy = ev.clientY - dragStartRef.current.startY;
      const newX = Math.max(10, Math.min(window.innerWidth - 100, dragStartRef.current.initX + dx));
      const newY = Math.max(40, Math.min(window.innerHeight - 60, dragStartRef.current.initY + dy));
      setPos({ x: newX, y: newY });
    };

    const handlePointerUp = () => {
      dragStartRef.current = null;
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      setPos((cur) => {
        try {
          localStorage.setItem(storageKey, JSON.stringify(cur));
        } catch {
          // ignore
        }
        return cur;
      });
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isMaximized || e.button !== 0) return;
    e.stopPropagation();

    resizeStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initW: size.w,
      initH: size.h,
    };

    const handlePointerMove = (ev: PointerEvent) => {
      if (!resizeStartRef.current) return;
      const dw = ev.clientX - resizeStartRef.current.startX;
      const dh = ev.clientY - resizeStartRef.current.startY;
      const newW = Math.max(minWidth, Math.min(window.innerWidth - pos.x - 10, resizeStartRef.current.initW + dw));
      const newH = Math.max(minHeight, Math.min(window.innerHeight - pos.y - 10, resizeStartRef.current.initH + dh));
      setSize({ w: newW, h: newH });
    };

    const handlePointerUp = () => {
      resizeStartRef.current = null;
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      setSize((cur) => {
        try {
          localStorage.setItem(`${storageKey}_size`, JSON.stringify(cur));
        } catch {
          // ignore
        }
        return cur;
      });
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
  };

  const toggleMaximize = () => {
    if (isMaximized) {
      if (preMaxState) {
        setPos({ x: preMaxState.x, y: preMaxState.y });
        setSize({ w: preMaxState.w, h: preMaxState.h });
      }
      setIsMaximized(false);
    } else {
      setPreMaxState({ x: pos.x, y: pos.y, w: size.w, h: size.h });
      setPos({ x: 10, y: 44 });
      setSize({ w: window.innerWidth - 20, h: window.innerHeight - 52 });
      setIsMaximized(true);
    }
  };

  return (
    <div
      className={`mevo-undocked-window ${isMaximized ? 'maximized' : ''}`}
      style={{
        position: 'fixed',
        left: isMaximized ? 10 : pos.x,
        top: isMaximized ? 44 : pos.y,
        width: isMaximized ? window.innerWidth - 20 : size.w,
        height: isMaximized ? window.innerHeight - 52 : size.h,
        zIndex: 1350,
      }}
    >
      <header
        className="mevo-undocked-header"
        onPointerDown={handleHeaderPointerDown}
      >
        <div className="undocked-hdr-left">
          <Move size={13} className="undocked-drag-icon" />
          <span className="undocked-title">{title}</span>
          <span className="undocked-badge">FLOATING</span>
        </div>

        <div className="undocked-hdr-actions">
          {onPopoutToScreen && (
            <button
              type="button"
              className="undocked-btn"
              onClick={onPopoutToScreen}
              title="Pop out into separate browser window (load on a 2nd screen/monitor)"
            >
              <Monitor size={12} />
              <span className="tb-hide-xs">Pop Out</span>
            </button>
          )}

          {onDockBack && (
            <button
              type="button"
              className="undocked-btn"
              onClick={onDockBack}
              title="Dock back into terminal"
            >
              <ArrowDownToLine size={12} />
              <span className="tb-hide-xs">Dock Back</span>
            </button>
          )}

          <button
            type="button"
            className="undocked-icon-btn"
            onClick={toggleMaximize}
            title={isMaximized ? 'Restore window size' : 'Maximize window'}
          >
            {isMaximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>

          <button
            type="button"
            className="undocked-icon-btn undocked-close-btn"
            onClick={onClose}
            title="Close / Hide"
          >
            <X size={13} />
          </button>
        </div>
      </header>

      <div className="mevo-undocked-content">
        {children}
      </div>

      {!isMaximized && (
        <div
          className="mevo-undocked-resizer"
          onPointerDown={handleResizePointerDown}
          title="Drag to resize window"
        />
      )}
    </div>
  );
};
