import React, { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';

interface MevoAiFloatingButtonProps {
  onClick: () => void;
  open?: boolean;
}

const STORAGE_KEY = 'mevo_ai_floating_pos';

interface Position {
  x: number;
  y: number;
}

export const MevoAiFloatingButton: React.FC<MevoAiFloatingButtonProps> = ({
  onClick,
  open = false,
}) => {
  const [pos, setPos] = useState<Position | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const dragStartRef = useRef<{
    startX: number;
    startY: number;
    initX: number;
    initY: number;
    moved: boolean;
  } | null>(null);

  // Initialize position from localStorage or default to bottom-right
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Position;
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          const clampedX = Math.max(12, Math.min(window.innerWidth - 135, parsed.x));
          const clampedY = Math.max(48, Math.min(window.innerHeight - 56, parsed.y));
          setPos({ x: clampedX, y: clampedY });
          return;
        }
      }
    } catch {
      // ignore parse failure
    }
    // Default position: bottom-right corner above dock
    setPos({
      x: Math.max(12, window.innerWidth - 135),
      y: Math.max(48, window.innerHeight - 68),
    });
  }, []);

  // Window resize bounds containment
  useEffect(() => {
    const handleResize = () => {
      setPos((prev) => {
        if (!prev) return null;
        const btnW = btnRef.current?.offsetWidth || 120;
        const btnH = btnRef.current?.offsetHeight || 38;
        const x = Math.max(12, Math.min(window.innerWidth - btnW - 12, prev.x));
        const y = Math.max(42, Math.min(window.innerHeight - btnH - 12, prev.y));
        return { x, y };
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!pos) return;
    if (e.button !== 0) return;

    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initX: pos.x,
      initY: pos.y,
      moved: false,
    };

    const handlePointerMove = (moveEv: PointerEvent) => {
      if (!dragStartRef.current) return;
      const dx = moveEv.clientX - dragStartRef.current.startX;
      const dy = moveEv.clientY - dragStartRef.current.startY;

      if (!dragStartRef.current.moved && Math.hypot(dx, dy) > 4) {
        dragStartRef.current.moved = true;
        setIsDragging(true);
      }

      if (dragStartRef.current.moved) {
        const btnW = btnRef.current?.offsetWidth || 120;
        const btnH = btnRef.current?.offsetHeight || 38;
        const newX = Math.max(12, Math.min(window.innerWidth - btnW - 12, dragStartRef.current.initX + dx));
        const newY = Math.max(42, Math.min(window.innerHeight - btnH - 12, dragStartRef.current.initY + dy));
        setPos({ x: newX, y: newY });
      }
    };

    const handlePointerUp = () => {
      const moved = dragStartRef.current?.moved;
      dragStartRef.current = null;
      setIsDragging(false);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);

      if (!moved) {
        onClick();
      } else {
        setPos((current) => {
          if (current) {
            try {
              localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
            } catch {
              // ignore
            }
          }
          return current;
        });
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
  };

  if (open || !pos) return null;

  return (
    <button
      ref={btnRef}
      type="button"
      className={`mevo-ai-floating-btn ${isDragging ? 'dragging' : ''}`}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
      }}
      onPointerDown={handlePointerDown}
      title="MEVO AI Copilot — Drag anywhere, click to ask anything"
      aria-label="Open MEVO AI Copilot"
    >
      <span className="mai-float-dot" />
      <Sparkles size={13} className="mai-float-sparkle" />
      <span className="mai-float-label">MEVO AI</span>
    </button>
  );
};
