export type DockLocation = 'docked' | 'floating' | 'popout';

export type DockableModuleId =
  | 'rightDock'
  | 'bottomDock'
  | 'scanner'
  | 'quant'
  | 'script'
  | 'calendar'
  | 'fundamentals'
  | 'journal'
  | 'intelligence'
  | 'knowledge'
  | 'replay';

export interface DockingStateMap {
  [key: string]: DockLocation;
}

const STORAGE_KEY = 'mevo_docking_states';

export const DOCKABLE_MODULE_META: Record<
  DockableModuleId,
  { label: string; defaultWidth: number; defaultHeight: number }
> = {
  rightDock: { label: 'Right Sidebar', defaultWidth: 380, defaultHeight: 650 },
  bottomDock: { label: 'Bottom Dock', defaultWidth: 920, defaultHeight: 380 },
  scanner: { label: 'Market Scanner', defaultWidth: 1040, defaultHeight: 700 },
  quant: { label: 'Quant Research Lab', defaultWidth: 1100, defaultHeight: 750 },
  script: { label: 'Script Studio', defaultWidth: 1060, defaultHeight: 720 },
  calendar: { label: 'Economic Calendar', defaultWidth: 960, defaultHeight: 680 },
  fundamentals: { label: 'Fundamental Terminal', defaultWidth: 980, defaultHeight: 700 },
  journal: { label: 'Trading Journal', defaultWidth: 1040, defaultHeight: 720 },
  intelligence: { label: 'Intelligence Hub', defaultWidth: 1080, defaultHeight: 740 },
  knowledge: { label: 'Knowledge Centre', defaultWidth: 1120, defaultHeight: 780 },
  replay: { label: 'Replay Sessions', defaultWidth: 880, defaultHeight: 600 },
};

export function loadDockingStates(): DockingStateMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null) {
        return parsed;
      }
    }
  } catch {
    // ignore parse error
  }
  return {
    rightDock: 'docked',
    bottomDock: 'docked',
    scanner: 'docked',
    quant: 'docked',
    script: 'docked',
    calendar: 'docked',
    fundamentals: 'docked',
    journal: 'docked',
    intelligence: 'docked',
    knowledge: 'docked',
    replay: 'docked',
  };
}

export function saveDockingStates(states: DockingStateMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(states));
  } catch {
    // ignore
  }
}
