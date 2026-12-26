import React, { useState } from 'react';
import type { DockLocation } from '../../engine/docking/dockingManager';
import { PopoutPortal } from './PopoutPortal';
import { UndockedWindow } from './UndockedWindow';

interface UndockedContainerProps {
  id: string;
  title: string;
  location: DockLocation;
  onLocationChange: (loc: DockLocation) => void;
  onDockBack: () => void;
  onClose: () => void;
  onToast?: (msg: string) => void;
  children: React.ReactNode;
  defaultWidth?: number;
  defaultHeight?: number;
}

export const UndockedContainer: React.FC<UndockedContainerProps> = ({
  id,
  title,
  location,
  onLocationChange,
  onDockBack,
  onClose,
  onToast,
  children,
  defaultWidth = 850,
  defaultHeight = 550,
}) => {
  const [internalLocation, setInternalLocation] = useState<DockLocation>(location);

  // Sync if prop changes
  React.useEffect(() => {
    setInternalLocation(location);
  }, [location]);

  if (internalLocation === 'docked') {
    return null;
  }

  if (internalLocation === 'popout') {
    return (
      <PopoutPortal
        title={title}
        width={defaultWidth}
        height={defaultHeight}
        onClose={onClose}
        onDockBack={() => {
          onDockBack();
          onToast?.(`Docked "${title}" back into terminal`);
        }}
        onFallbackToFloating={() => {
          setInternalLocation('floating');
          onLocationChange('floating');
          onToast?.(`Pop-up was blocked by browser. Showing "${title}" as floating panel instead.`);
        }}
      >
        {children}
      </PopoutPortal>
    );
  }

  return (
    <UndockedWindow
      id={id}
      title={title}
      defaultWidth={defaultWidth}
      defaultHeight={defaultHeight}
      onClose={onClose}
      onDockBack={() => {
        onDockBack();
        onToast?.(`Docked "${title}" back into terminal`);
      }}
      onPopoutToScreen={() => {
        setInternalLocation('popout');
        onLocationChange('popout');
        onToast?.(`Popped out "${title}" to separate window for multi-screen use`);
      }}
    >
      {children}
    </UndockedWindow>
  );
};
