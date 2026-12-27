import React from 'react';
import {
  Bell,
  BookOpen,
  CalendarDays,
  Code2,
  Crosshair,
  GraduationCap,
  Landmark,
  Layers,
  PanelBottom,
  PanelRight,
  Settings,
  Sigma,
} from 'lucide-react';
import type { DockLocation } from '../engine/docking/dockingManager';

interface RightToolRailProps {
  rightOpen: boolean;
  bottomOpen: boolean;
  scannerOpen: boolean;
  quantLabOpen: boolean;
  scriptStudioOpen: boolean;
  journalOpen: boolean;
  intelligenceOpen: boolean;
  knowledgeOpen?: boolean;
  fundamentalsOpen: boolean;
  unreadNotificationsCount?: number;
  dockingStates?: Record<string, DockLocation>;
  onToggleRight: () => void;
  onToggleBottom: () => void;
  onOpenScanner: () => void;
  onOpenQuantLab: () => void;
  onOpenScriptStudio: () => void;
  onOpenCalendar: () => void;
  onOpenJournal: () => void;
  onOpenIntelligence: () => void;
  onOpenKnowledge?: () => void;
  onOpenFundamentals: () => void;
  onOpenNotifications?: () => void;
  onOpenSettings?: () => void;
}

export const RightToolRail: React.FC<RightToolRailProps> = ({
  rightOpen,
  bottomOpen,
  scannerOpen,
  quantLabOpen,
  scriptStudioOpen,
  journalOpen,
  intelligenceOpen,
  knowledgeOpen = false,
  fundamentalsOpen,
  unreadNotificationsCount = 0,
  dockingStates = {},
  onToggleRight,
  onToggleBottom,
  onOpenScanner,
  onOpenQuantLab,
  onOpenScriptStudio,
  onOpenCalendar,
  onOpenJournal,
  onOpenIntelligence,
  onOpenKnowledge,
  onOpenFundamentals,
  onOpenNotifications,
  onOpenSettings,
}) => {
  return (
    <aside className="mevo-right-rail" aria-label="Panels and Modules Rail">
      {/* Dock Panels */}
      <button
        type="button"
        className={`rail-btn ${rightOpen ? 'active' : ''}`}
        onClick={onToggleRight}
        title={
          dockingStates.rightDock && dockingStates.rightDock !== 'docked'
            ? `Right Sidebar (${dockingStates.rightDock})`
            : rightOpen
              ? 'Hide Right Sidebar (Alt+S)'
              : 'Show Right Sidebar (Alt+S)'
        }
        aria-label="Toggle Right Sidebar"
        aria-pressed={rightOpen}
      >
        <PanelRight size={15} />
      </button>

      <button
        type="button"
        className={`rail-btn ${bottomOpen ? 'active' : ''}`}
        onClick={onToggleBottom}
        title={
          dockingStates.bottomDock && dockingStates.bottomDock !== 'docked'
            ? `Bottom Dock (${dockingStates.bottomDock})`
            : bottomOpen
              ? 'Hide Bottom Dock'
              : 'Show Bottom Dock (Heatmap, Alerts & Analytics)'
        }
        aria-label="Toggle Bottom Dock"
        aria-pressed={bottomOpen}
      >
        <PanelBottom size={15} />
      </button>

      <div className="rail-sep" />

      {/* Modules */}
      <button
        type="button"
        className={`rail-btn ${scannerOpen ? 'active' : ''}`}
        onClick={onOpenScanner}
        title="Market Scanner & Screener"
        aria-label="Market Scanner"
      >
        <Crosshair size={14} />
      </button>

      <button
        type="button"
        className={`rail-btn ${quantLabOpen ? 'active' : ''}`}
        onClick={onOpenQuantLab}
        title="Quant Research Lab"
        aria-label="Quant Research Lab"
      >
        <Sigma size={14} />
      </button>

      <button
        type="button"
        className={`rail-btn ${scriptStudioOpen ? 'active' : ''}`}
        onClick={onOpenScriptStudio}
        title="MEVO Script Studio"
        aria-label="Script Studio"
      >
        <Code2 size={14} />
      </button>

      <button
        type="button"
        className="rail-btn"
        onClick={onOpenCalendar}
        title="Macroeconomic Calendar"
        aria-label="Macro Calendar"
      >
        <CalendarDays size={14} />
      </button>

      <button
        type="button"
        className={`rail-btn ${journalOpen ? 'active' : ''}`}
        onClick={onOpenJournal}
        title="Trading Journal"
        aria-label="Trading Journal"
      >
        <BookOpen size={14} />
      </button>

      <button
        type="button"
        className={`rail-btn ${intelligenceOpen ? 'active' : ''}`}
        onClick={onOpenIntelligence}
        title="Intelligence Hub"
        aria-label="Intelligence Hub"
      >
        <Layers size={14} />
      </button>

      {onOpenKnowledge && (
        <button
          type="button"
          className={`rail-btn ${knowledgeOpen ? 'active' : ''}`}
          onClick={onOpenKnowledge}
          title="Knowledge Centre"
          aria-label="Knowledge Centre"
        >
          <GraduationCap size={14} />
        </button>
      )}

      <button
        type="button"
        className={`rail-btn ${fundamentalsOpen ? 'active' : ''}`}
        onClick={onOpenFundamentals}
        title="Fundamental Valuation"
        aria-label="Fundamental Valuation"
      >
        <Landmark size={14} />
      </button>

      <div className="rail-sep" />

      {onOpenNotifications && (
        <button
          type="button"
          className="rail-btn relative"
          onClick={onOpenNotifications}
          title={
            unreadNotificationsCount > 0
              ? `Notifications (${unreadNotificationsCount} unread)`
              : 'Notification Centre'
          }
          aria-label="Notification Centre"
        >
          <Bell size={14} />
          {unreadNotificationsCount > 0 && <span className="rail-notif-dot" />}
        </button>
      )}

      {onOpenSettings && (
        <button
          type="button"
          className="rail-btn"
          onClick={onOpenSettings}
          title="Interface & Dock Settings"
          aria-label="Interface & Dock Settings"
        >
          <Settings size={14} />
        </button>
      )}
    </aside>
  );
};
