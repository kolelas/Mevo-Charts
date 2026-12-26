import React from 'react';
import { ExternalLink, Monitor, Settings } from 'lucide-react';
import type { DockLocation } from '../../engine/docking/dockingManager';
import { UndockedContainer } from './UndockedContainer';

interface DockableModuleOverlayProps {
  id: string;
  title: string;
  open: boolean;
  location: DockLocation;
  defaultWidth?: number;
  defaultHeight?: number;
  onLocationChange: (loc: DockLocation) => void;
  onClose: () => void;
  onToast?: (msg: string) => void;
  children: React.ReactNode;
}

export interface ModuleDockIconsProps {
  title: string;
  location: DockLocation;
  onLocationChange: (loc: DockLocation) => void;
  onOpenSettings?: () => void;
  settingsTitle?: string;
  onToast?: (msg: string) => void;
}

/**
 * Compact inline icon controls for specific module headers (Float, Pop Out to Screen,
 * and optional Module Settings). Replaces floating fixed overlay bars so buttons never collide.
 */
export const ModuleDockIcons: React.FC<ModuleDockIconsProps> = ({
  title,
  location,
  onLocationChange,
  onOpenSettings,
  settingsTitle,
  onToast,
}) => {
  if (location !== 'docked') {
    if (!onOpenSettings) return null;
    return (
      <div className="mmdb-inline-actions" role="toolbar" aria-label={`${title} module controls`}>
        <button
          type="button"
          className="mmdb-icon-btn"
          onClick={onOpenSettings}
          title={settingsTitle || `${title} Settings`}
          aria-label={settingsTitle || `${title} Settings`}
        >
          <Settings size={14} />
        </button>
      </div>
    );
  }

  return (
    <div className="mmdb-inline-actions" role="toolbar" aria-label={`${title} docking controls`}>
      {onOpenSettings && (
        <button
          type="button"
          className="mmdb-icon-btn"
          onClick={onOpenSettings}
          title={settingsTitle || `${title} Settings`}
          aria-label={settingsTitle || `${title} Settings`}
        >
          <Settings size={14} />
        </button>
      )}
      <button
        type="button"
        className="mmdb-icon-btn"
        onClick={() => {
          onLocationChange('floating');
          onToast?.(`Undocked "${title}" as floating window`);
        }}
        title={`Undock ${title} as a draggable floating window`}
        aria-label={`Float ${title}`}
      >
        <ExternalLink size={14} />
      </button>
      <button
        type="button"
        className="mmdb-icon-btn mmdb-icon-btn-screen"
        onClick={() => {
          onLocationChange('popout');
          onToast?.(`Popped out "${title}" onto a separate screen`);
        }}
        title={`Pop out ${title} onto a separate screen/window`}
        aria-label={`Pop out ${title}`}
      >
        <Monitor size={14} />
      </button>
    </div>
  );
};

/**
 * Wraps any modal-based terminal module so users can switch seamlessly between:
 * - Docked modal overlay (with inline header dock icons passed directly into the module)
 * - Undocked floating draggable/resizable window inside the terminal
 * - Detached popout browser window for multi-screen/monitor setups
 */
export const DockableModuleOverlay: React.FC<DockableModuleOverlayProps> = ({
  id,
  title,
  open,
  location,
  defaultWidth = 1040,
  defaultHeight = 720,
  onLocationChange,
  onClose,
  onToast,
  children,
}) => {
  if (!open) return null;

  if (location === 'floating' || location === 'popout') {
    return (
      <UndockedContainer
        id={id}
        title={title}
        location={location}
        defaultWidth={defaultWidth}
        defaultHeight={defaultHeight}
        onLocationChange={onLocationChange}
        onDockBack={() => onLocationChange('docked')}
        onClose={onClose}
        onToast={onToast}
      >
        <div className="mevo-embedded-module">{children}</div>
      </UndockedContainer>
    );
  }

  return <>{children}</>;
};
