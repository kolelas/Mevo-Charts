/**
 * MEVO Charts — Centralized Drawing Toolbox
 *
 * Desktop-first, responsive single entry point for all drawing tools,
 * general actions, search, persistent favorites (with custom ordering),
 * and honest unsupported-tool disclosures.
 *
 * Every category, tile, search result, and favorite originates strictly from
 * `src/engine/drawings/catalog.ts` (single source of truth).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Anchor,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  BarChart3,
  BoxSelect,
  Brush,
  ChevronLeft,
  ChevronRight,
  Circle,
  Compass,
  Crosshair,
  Eraser,
  Eye,
  EyeOff,
  Flag,
  Ghost,
  GitBranch,
  Highlighter,
  Image as ImageIcon,
  Info,
  Layers,
  Lock,
  Magnet,
  MapPin,
  MessageCircle,
  MessageSquare,
  Minus,
  MoreVertical,
  MousePointer2,
  MoveRight,
  PenTool,
  Percent,
  Pin,
  PieChart,
  Radio,
  RectangleHorizontal,
  RotateCw,
  Ruler,
  Search,
  Settings,
  Shapes,
  Sparkles,
  Spline,
  Square,
  Star,
  StickyNote,
  Table2,
  Tag,
  Trash2,
  TrendingDown,
  TrendingUp,
  Triangle,
  Type,
  Unlock,
  Waves,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  DRAWING_TOOL_CATALOG,
  TOOLBOX_CATEGORIES,
  TOOLBOX_ENTRY_MAP,
  TOOLBOX_GENERAL_ACTIONS,
  TOOLBOX_UNSUPPORTED_ENTRIES,
  TOOL_META_MAP,
  getEntriesForToolboxCategory,
  searchToolboxEntries,
  type ToolboxActionId,
  type ToolboxCategoryId,
  type ToolboxEntry,
} from '../engine/drawings/catalog';
import {
  loadDrawingFavorites,
  reorderDrawingFavorites,
  saveDrawingFavorites,
  toggleDrawingFavorite,
} from '../engine/drawings/favoritesStore';
import type { DrawingTool, MagnetMode, SnapTarget } from '../types/mevo';

interface DrawingToolboxProps {
  open: boolean;
  onClose: () => void;
  tool: DrawingTool;
  showDrawings: boolean;
  allLocked: boolean;
  stayInDrawMode: boolean;
  magnetMode: MagnetMode;
  snapTargets: SnapTarget[];
  canUndo: boolean;
  drawingCount?: number;
  onSelectTool: (t: DrawingTool) => void;
  onToggleDrawVis: () => void;
  onToggleLockAll: () => void;
  onToggleStayInDraw: () => void;
  onChangeMagnetMode: (m: MagnetMode) => void;
  onToggleSnapTarget: (t: SnapTarget) => void;
  onUndoDraw: () => void;
  onClearDraw: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onOpenObjectTree: () => void;
  onOpenDrawingSettings?: () => void;
}

const SNAP_TARGET_LABELS: Array<{ id: SnapTarget; label: string }> = [
  { id: 'ohlc', label: 'OHLC' },
  { id: 'hl', label: 'High / Low' },
  { id: 'oc', label: 'Open / Close' },
  { id: 'nearest', label: 'Nearest' },
  { id: 'anchors', label: 'Anchors' },
];

function renderEntryIcon(entry: ToolboxEntry, magnetMode: MagnetMode, showDrawings: boolean, allLocked: boolean): React.ReactNode {
  const sz = 16;
  switch (entry.id) {
    // General Tools & Actions
    case 'cursor':
      return <MousePointer2 size={sz} />;
    case 'measure':
      return <Ruler size={sz} />;
    case 'eraser':
      return <Eraser size={sz} />;
    case 'action_keep_drawing':
      return <Pin size={sz} />;
    case 'action_hide_drawings':
      return showDrawings ? <EyeOff size={sz} /> : <Eye size={sz} />;
    case 'action_lock_all':
      return allLocked ? <Unlock size={sz} /> : <Lock size={sz} />;
    case 'action_magnet_mode':
      return <Magnet size={sz} style={{ opacity: magnetMode === 'off' ? 0.6 : 1 }} />;
    case 'action_remove_all':
      return <Trash2 size={sz} />;
    case 'action_zoom_in':
      return <ZoomIn size={sz} />;
    case 'action_zoom_out':
      return <ZoomOut size={sz} />;

    // Trend Tools
    case 'trend':
      return <TrendingUp size={sz} />;
    case 'ray':
      return <ArrowUpRight size={sz} />;
    case 'info_line':
      return <Info size={sz} />;
    case 'ext_trend':
      return <MoveRight size={sz} />;
    case 'trend_angle':
      return <Compass size={sz} />;
    case 'hline':
    case 'ext_hline':
      return <Minus size={sz} />;
    case 'hray':
      return <ArrowRight size={sz} />;
    case 'vline':
    case 'ext_vline':
      return <span className="inline-block w-[1.5px] h-4 bg-current rounded-full" />;
    case 'vray':
      return <ArrowUp size={sz} />;
    case 'crossline':
      return <Crosshair size={sz} />;
    case 'parallel_channel':
    case 'disjoint_channel':
    case 'flat_top_bottom':
      return <GitBranch size={sz} />;
    case 'regression_channel':
      return <Activity size={sz} />;

    // Gann & Fib
    case 'fib':
    case 'fib_ext':
    case 'fib_proj':
    case 'fib_channel':
      return <Percent size={sz} />;
    case 'fib_time':
    case 'fib_time_trend':
      return <BarChart3 size={sz} />;
    case 'fib_fan':
    case 'gann_fan':
    case 'pitchfan':
      return <Radio size={sz} />;
    case 'fib_circles':
      return <Circle size={sz} />;
    case 'fib_arcs':
    case 'fib_spiral':
    case 'fib_wedge':
      return <Spline size={sz} />;
    case 'gann_box':
      return <BoxSelect size={sz} />;
    case 'pitchfork':
    case 'schiff_pitchfork':
    case 'mod_schiff_pitchfork':
      return <GitBranch size={sz} />;

    // Patterns
    case 'xabcd_pattern':
    case 'cypher_pattern':
    case 'head_shoulders':
    case 'abcd_pattern':
    case 'three_drives_pattern':
      return <Activity size={sz} />;
    case 'triangle':
      return <Triangle size={sz} />;
    case 'elliott_impulse':
    case 'elliott_correction':
    case 'elliott_triangle':
    case 'elliott_double_combo':
    case 'elliott_triple_combo':
      return <Waves size={sz} />;
    case 'cyclic_lines':
      return <BarChart3 size={sz} />;

    // Forecasting & Measurement
    case 'long_pos':
      return <TrendingUp size={sz} />;
    case 'short_pos':
      return <TrendingDown size={sz} />;
    case 'position_forecast':
      return <ArrowUpRight size={sz} />;
    case 'anchored_vwap':
      return <Anchor size={sz} />;
    case 'bar_pattern':
    case 'fixed_range_vp':
    case 'anchored_vp':
      return <BarChart3 size={sz} />;
    case 'ghost_feed':
      return <Ghost size={sz} />;
    case 'sector':
      return <PieChart size={sz} />;

    // Shapes
    case 'rect':
      return <RectangleHorizontal size={sz} />;
    case 'rotated_rect':
      return <RotateCw size={sz} />;
    case 'path':
      return <ArrowUpRight size={sz} />;
    case 'circle':
      return <Circle size={sz} />;
    case 'ellipse':
      return <Square size={sz} className="rounded-full" />;
    case 'polyline':
      return <Spline size={sz} />;
    case 'polygon':
      return <Shapes size={sz} />;

    // Annotation
    case 'brush':
      return <Brush size={sz} />;
    case 'highlighter':
      return <Highlighter size={sz} />;
    case 'arrow_marker':
    case 'arrow':
      return <ArrowUpRight size={sz} />;
    case 'arrow_mark_up':
      return <ArrowUp size={sz} />;
    case 'arrow_mark_down':
      return <ArrowDown size={sz} />;
    case 'text':
    case 'anchored_text':
      return <Type size={sz} />;
    case 'note':
    case 'price_note':
      return <StickyNote size={sz} />;
    case 'pin':
      return <MapPin size={sz} />;
    case 'callout':
      return <MessageSquare size={sz} />;
    case 'comment':
      return <MessageCircle size={sz} />;
    case 'price_label':
      return <Tag size={sz} />;
    case 'table':
      return <Table2 size={sz} />;
    case 'signpost':
      return <PenTool size={sz} />;
    case 'flag_mark':
      return <Flag size={sz} />;
    case 'image':
      return <ImageIcon size={sz} />;
    default:
      return <Sparkles size={sz} />;
  }
}

export const DrawingToolbox: React.FC<DrawingToolboxProps> = ({
  open,
  onClose,
  tool,
  showDrawings,
  allLocked,
  stayInDrawMode,
  magnetMode,
  snapTargets,
  canUndo,
  drawingCount = 0,
  onSelectTool,
  onToggleDrawVis,
  onToggleLockAll,
  onToggleStayInDraw,
  onChangeMagnetMode,
  onToggleSnapTarget,
  onUndoDraw,
  onClearDraw,
  onZoomIn,
  onZoomOut,
  onOpenObjectTree,
  onOpenDrawingSettings,
}) => {
  const [activeCategory, setActiveCategory] = useState<ToolboxCategoryId>('tools');
  const [query, setQuery] = useState('');
  const [favorites, setFavorites] = useState<string[]>(() => loadDrawingFavorites());
  const [overflowId, setOverflowId] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (overflowId) {
          e.stopPropagation();
          setOverflowId(null);
        } else if (confirmClearOpen) {
          e.stopPropagation();
          setConfirmClearOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, overflowId, confirmClearOpen, onClose]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setOverflowId(null);
      setConfirmClearOpen(false);
    }
  }, [open]);

  const trimmedQuery = query.trim();

  const visibleEntries = useMemo(() => {
    if (trimmedQuery) {
      return searchToolboxEntries(trimmedQuery);
    }
    if (activeCategory === 'favorites') {
      return favorites
        .map((id) => TOOLBOX_ENTRY_MAP[id])
        .filter((e): e is ToolboxEntry => Boolean(e && e.kind !== 'unsupported'));
    }
    return getEntriesForToolboxCategory(activeCategory);
  }, [activeCategory, favorites, trimmedQuery]);

  const handleToggleFavorite = useCallback((id: string) => {
    setFavorites((prev) => {
      const next = toggleDrawingFavorite(prev, id);
      saveDrawingFavorites(next);
      return next;
    });
  }, []);

  const handleReorderFavorite = useCallback((index: number, delta: -1 | 1) => {
    setFavorites((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = reorderDrawingFavorites(prev, index, target);
      saveDrawingFavorites(next);
      return next;
    });
  }, []);

  const requestClearDrawings = useCallback(() => {
    if (drawingCount > 0) {
      setConfirmClearOpen(true);
    } else {
      onClearDraw();
    }
  }, [drawingCount, onClearDraw]);

  const handleAction = useCallback(
    (actionId: ToolboxActionId) => {
      switch (actionId) {
        case 'keep_drawing':
          onToggleStayInDraw();
          break;
        case 'hide_drawings':
          onToggleDrawVis();
          break;
        case 'lock_all':
          onToggleLockAll();
          break;
        case 'magnet_mode': {
          const order: MagnetMode[] = ['off', 'weak', 'strong'];
          const next = order[(order.indexOf(magnetMode) + 1) % order.length];
          onChangeMagnetMode(next);
          break;
        }
        case 'remove_all':
          requestClearDrawings();
          break;
        case 'zoom_in':
          onZoomIn();
          break;
        case 'zoom_out':
          onZoomOut();
          break;
      }
    },
    [
      magnetMode,
      onChangeMagnetMode,
      requestClearDrawings,
      onToggleDrawVis,
      onToggleLockAll,
      onToggleStayInDraw,
      onZoomIn,
      onZoomOut,
    ]
  );

  const isEntryActive = (entry: ToolboxEntry): boolean => {
    if (entry.kind === 'draw' && entry.toolId) return tool === entry.toolId;
    if (entry.actionId === 'keep_drawing') return stayInDrawMode;
    if (entry.actionId === 'hide_drawings') return !showDrawings;
    if (entry.actionId === 'lock_all') return allLocked;
    if (entry.actionId === 'magnet_mode') return magnetMode !== 'off';
    return false;
  };

  const getTileLabel = (entry: ToolboxEntry): string => {
    if (entry.actionId === 'magnet_mode') {
      if (magnetMode === 'weak') return 'Weak magnet';
      if (magnetMode === 'strong') return 'Strong magnet';
      return 'Magnet off';
    }
    if (entry.actionId === 'hide_drawings') {
      return showDrawings ? 'Hide drawings' : 'Show drawings';
    }
    if (entry.actionId === 'lock_all') {
      return allLocked ? 'Unlock all' : 'Lock all drawings';
    }
    return entry.shortName;
  };

  if (!open) return null;

  const activeToolMeta = TOOL_META_MAP[tool];

  return (
    <div
      className="fixed left-[48px] top-[52px] z-50 w-[396px] max-w-[calc(100vw-58px)] max-h-[calc(100vh-68px)] flex flex-col rounded-xl overflow-hidden"
      role="dialog"
      aria-label="Drawing Toolbox"
      style={{
        background: 'var(--surface-modal)',
        backdropFilter: 'var(--glass-blur-heavy)',
        WebkitBackdropFilter: 'var(--glass-blur-heavy)',
        color: '#E6EAF2',
        boxShadow: 'var(--glass-specular-soft), var(--glass-shadow-deep)',
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-4 py-3 border-b shrink-0"
        style={{
          borderColor: 'rgba(255, 255, 255, 0.09)',
          background: 'linear-gradient(180deg, rgba(255, 255, 255, 0.045) 0%, transparent 100%)',
        }}
      >
        <div className="min-w-0">
          <div className="text-[15px] font-semibold tracking-tight text-slate-100 leading-none">
            Drawings
          </div>
          <div className="mt-1.5 text-[11.5px] text-slate-400 truncate">
            Active: <span className="text-purple-200 font-medium">{activeToolMeta?.name || tool}</span>
            {stayInDrawMode ? ' · Keep drawing on' : ''}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close drawing toolbox"
          className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-white/10"
        >
          <X size={15} />
        </button>
      </div>

      {/* Search */}
      <div className="px-4 pt-3 pb-2 shrink-0">
        <div
          className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg"
          style={{
            background: 'var(--glass-bg-inset)',
            boxShadow: 'inset 0 1px 2px rgba(0, 0, 0, 0.3), inset 0 -1px 0 rgba(255, 255, 255, 0.08)',
          }}
        >
          <Search size={13} className="text-slate-500 shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOverflowId(null);
            }}
            placeholder="Search tools, aliases, or categories..."
            aria-label="Search drawing tools"
            className="w-full bg-transparent border-0 p-0 text-[12.5px] text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                searchInputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="p-0.5 text-slate-500 hover:text-slate-200"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Category Tabs — switching never cancels active drawing */}
      {!trimmedQuery && (
        <div
          className="flex items-center gap-1 px-2.5 pb-2 border-b shrink-0"
          style={{ borderColor: 'rgba(255, 255, 255, 0.07)' }}
        >
          <button
            type="button"
            aria-label="Scroll categories left"
            onClick={() => tabsRef.current?.scrollBy({ left: -140, behavior: 'smooth' })}
            className="p-1 rounded text-slate-500 hover:text-slate-200 shrink-0"
          >
            <ChevronLeft size={12} />
          </button>
          <div
            ref={tabsRef}
            onWheel={(e) => {
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && tabsRef.current) {
                tabsRef.current.scrollLeft += e.deltaY;
              }
            }}
            className="flex items-center gap-1 overflow-x-auto flex-1 min-w-0 py-0.5"
            role="tablist"
            aria-label="Drawing tool categories"
          >
            {TOOLBOX_CATEGORIES.map((cat) => {
              const isActive = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => {
                    setActiveCategory(cat.id);
                    setOverflowId(null);
                  }}
                  className="px-3 py-1.5 rounded-md text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors"
                  style={{
                    backgroundColor: isActive ? 'rgba(167, 139, 250, 0.2)' : 'transparent',
                    color: isActive ? '#F3E8FF' : '#9CA3B4',
                    boxShadow: isActive ? 'inset 0 1px 0 rgba(255, 255, 255, 0.14)' : 'none',
                  }}
                >
                  {cat.id === 'favorites' ? (
                    <span className="inline-flex items-center gap-1">
                      <Star size={11} className={favorites.length > 0 ? 'text-amber-400' : ''} />
                      {cat.label}
                    </span>
                  ) : (
                    cat.label
                  )}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-label="Scroll categories right"
            onClick={() => tabsRef.current?.scrollBy({ left: 140, behavior: 'smooth' })}
            className="p-1 rounded text-slate-500 hover:text-slate-200 shrink-0"
          >
            <ChevronRight size={12} />
          </button>
        </div>
      )}

      {/* Body Grid */}
      <div className="flex-1 overflow-y-auto px-4 py-3 min-h-[260px]">
        {trimmedQuery && (
          <div className="mb-2 text-[11.5px] text-slate-400">
            {visibleEntries.length} result{visibleEntries.length === 1 ? '' : 's'} for{' '}
            <span className="text-slate-200">"{trimmedQuery}"</span>
          </div>
        )}

        {!trimmedQuery && activeCategory === 'favorites' && visibleEntries.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center py-12 px-4">
            <Ghost size={42} strokeWidth={1.5} className="text-slate-400 mb-3 opacity-85" />
            <div className="text-[14px] font-semibold text-slate-200">No favorites here yet</div>
            <p className="mt-2 text-[12px] text-slate-400 max-w-[260px] leading-relaxed">
              Browse any category above and click the star icon on a tool to pin it here in your preferred order.
            </p>
          </div>
        ) : !trimmedQuery && activeCategory === 'visuals' ? (
          <div className="flex flex-col items-center justify-center text-center py-10 px-4">
            <Sparkles size={34} strokeWidth={1.4} className="text-slate-500 mb-3" />
            <div className="text-[13.5px] font-semibold text-slate-200">No standalone visual stamps</div>
            <p className="mt-2 text-[12px] text-slate-400 max-w-[280px] leading-relaxed">
              Chart-level visual overlays (Volume Profile, Sessions, Footprint, and Market Structure) live inside Chart Settings and the top toolbar.
            </p>
          </div>
        ) : visibleEntries.length === 0 ? (
          <div className="text-center py-12 text-[12.5px] text-slate-400">
            No matching drawing tools found.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {visibleEntries.map((entry, idx) => {
              const isActive = isEntryActive(entry);
              const isFav = favorites.includes(entry.id);
              const isKeepDrawActive = entry.actionId === 'keep_drawing' && stayInDrawMode;
              const tileLabel = getTileLabel(entry);
              const showFavReorder = !trimmedQuery && activeCategory === 'favorites' && favorites.length > 1;
              const alignPopoverLeft = idx % 3 === 0;

              return (
                <div key={entry.id} className="relative group">
                  <button
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => {
                      setOverflowId(null);
                      if (entry.kind === 'draw' && entry.toolId) {
                        onSelectTool(entry.toolId);
                        onClose();
                      } else if (entry.actionId) {
                        handleAction(entry.actionId);
                      }
                    }}
                    title={`${entry.name}${entry.shortcut ? ` (${entry.shortcut})` : ''} — ${entry.description}`}
                    className="w-full h-[74px] px-2 py-2 rounded-lg flex flex-col items-center justify-center gap-1.5 text-center transition-colors whitespace-normal hover:bg-white/[0.06]"
                    style={{
                      background: isKeepDrawActive
                        ? '#E9D5FF'
                        : isActive
                          ? 'linear-gradient(180deg, rgba(167, 139, 250, 0.26) 0%, rgba(139, 92, 246, 0.14) 100%)'
                          : 'var(--glass-bg-card)',
                      boxShadow: isKeepDrawActive
                        ? 'none'
                        : 'var(--glass-specular-soft)',
                      color: isKeepDrawActive
                        ? '#0D0E14'
                        : isActive
                          ? '#F8FAFC'
                          : '#B4BCCB',
                    }}
                  >
                    <span className="shrink-0">
                      {renderEntryIcon(entry, magnetMode, showDrawings, allLocked)}
                    </span>
                    <span className="text-[11px] leading-snug font-medium line-clamp-2 w-full">
                      {tileLabel}
                    </span>
                  </button>

                  {/* Favorite toggle star */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleFavorite(entry.id);
                    }}
                    aria-label={isFav ? `Remove ${entry.name} from favorites` : `Add ${entry.name} to favorites`}
                    title={isFav ? 'Remove from Favorites' : 'Add to Favorites'}
                    className={`absolute top-1 left-1 p-1 rounded transition-opacity ${
                      isFav ? 'opacity-100 text-amber-400' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-slate-500 hover:text-amber-300'
                    }`}
                  >
                    <Star size={10} fill={isFav ? 'currentColor' : 'none'} />
                  </button>

                  {/* Reorder arrows on Favorites tab */}
                  {showFavReorder && (
                    <div className="absolute bottom-1 left-1 right-1 flex items-center justify-between opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity pointer-events-none">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleReorderFavorite(idx, -1);
                        }}
                        aria-label={`Move ${entry.name} left`}
                        className="pointer-events-auto p-0.5 rounded bg-black/75 text-slate-300 hover:text-white disabled:opacity-25"
                      >
                        <ArrowLeft size={9} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === visibleEntries.length - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleReorderFavorite(idx, 1);
                        }}
                        aria-label={`Move ${entry.name} right`}
                        className="pointer-events-auto p-0.5 rounded bg-black/75 text-slate-300 hover:text-white disabled:opacity-25"
                      >
                        <ArrowRight size={9} />
                      </button>
                    </div>
                  )}

                  {/* Overflow menu button on action tiles */}
                  {entry.hasOverflow && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOverflowId((cur) => (cur === entry.id ? null : entry.id));
                      }}
                      aria-label={`${entry.name} options`}
                      className="absolute top-1 right-1 p-1 rounded text-slate-400 hover:text-white hover:bg-black/40"
                    >
                      <MoreVertical size={11} />
                    </button>
                  )}

                  {/* Overflow popover menu */}
                  {entry.hasOverflow && overflowId === entry.id && (
                    <div
                      className={`absolute ${alignPopoverLeft ? 'left-0' : 'right-0'} top-7 z-50 w-[204px] rounded-lg p-2.5 space-y-2 text-[11.5px]`}
                      style={{
                        background: 'var(--surface-modal)',
                        backdropFilter: 'var(--glass-blur-heavy)',
                        WebkitBackdropFilter: 'var(--glass-blur-heavy)',
                        boxShadow: 'var(--glass-specular-soft), var(--glass-shadow-deep)',
                        color: '#E6EAF2',
                      }}
                    >
                      {entry.actionId === 'magnet_mode' && (
                        <>
                          <div className="text-[11px] font-semibold text-slate-400">Magnet strength</div>
                          <div className="grid grid-cols-3 gap-1">
                            {(['off', 'weak', 'strong'] as MagnetMode[]).map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => onChangeMagnetMode(m)}
                                className="py-1 rounded text-[11px] capitalize font-medium justify-center"
                                style={{
                                  backgroundColor: magnetMode === m ? 'rgba(167, 139, 250, 0.24)' : 'rgba(255,255,255,0.05)',
                                  color: magnetMode === m ? '#F8FAFC' : '#9CA3B4',
                                }}
                              >
                                {m}
                              </button>
                            ))}
                          </div>
                          <div className="pt-1.5 border-t border-white/10 text-[11px] font-semibold text-slate-400">
                            Snap targets
                          </div>
                          <div className="space-y-1">
                            {SNAP_TARGET_LABELS.map((st) => (
                              <label key={st.id} className="flex items-center gap-2 cursor-pointer text-[11.5px]">
                                <input
                                  type="checkbox"
                                  checked={snapTargets.includes(st.id)}
                                  onChange={() => onToggleSnapTarget(st.id)}
                                />
                                {st.label}
                              </label>
                            ))}
                          </div>
                        </>
                      )}

                      {entry.actionId === 'hide_drawings' && (
                        <div className="space-y-1">
                          <button
                            type="button"
                            className="w-full justify-start px-2 py-1 rounded hover:bg-white/10"
                            onClick={() => {
                              onToggleDrawVis();
                              setOverflowId(null);
                            }}
                          >
                            {showDrawings ? 'Hide all drawings' : 'Show all drawings'}
                          </button>
                          <button
                            type="button"
                            className="w-full justify-start px-2 py-1 rounded hover:bg-white/10"
                            onClick={() => {
                              onToggleLockAll();
                              setOverflowId(null);
                            }}
                          >
                            {allLocked ? 'Unlock all drawings' : 'Lock all drawings'}
                          </button>
                          <button
                            type="button"
                            className="w-full justify-start px-2 py-1 rounded hover:bg-white/10"
                            onClick={() => {
                              onOpenObjectTree();
                              setOverflowId(null);
                              onClose();
                            }}
                          >
                            <Layers size={11} /> Manage in Object Tree
                          </button>
                        </div>
                      )}

                      {entry.actionId === 'remove_all' && (
                        <div className="space-y-1">
                          <button
                            type="button"
                            className="w-full justify-start px-2 py-1 rounded text-rose-400 hover:bg-rose-500/15"
                            onClick={() => {
                              setOverflowId(null);
                              requestClearDrawings();
                            }}
                          >
                            <Trash2 size={11} /> Clear active chart
                          </button>
                          <button
                            type="button"
                            disabled={!canUndo}
                            className="w-full justify-start px-2 py-1 rounded hover:bg-white/10 disabled:opacity-40"
                            onClick={() => {
                              onUndoDraw();
                              setOverflowId(null);
                            }}
                          >
                            Undo last drawing change
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Inline Remove All Confirmation */}
      {confirmClearOpen && (
        <div
          className="px-4 py-3 border-t text-[12px] shrink-0 flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'rgba(224, 90, 90, 0.1)',
            borderColor: 'rgba(224, 90, 90, 0.3)',
            color: '#FCA5A5',
          }}
        >
          <span className="truncate">
            Remove {drawingCount} drawing{drawingCount === 1 ? '' : 's'} on this chart?
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmClearOpen(false)}
              className="px-2.5 py-1 rounded bg-white/[0.08] text-slate-200 hover:bg-white/15 text-[11.5px]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmClearOpen(false);
                onClearDraw();
              }}
              className="px-2.5 py-1 rounded bg-rose-600 text-white hover:bg-rose-500 font-semibold text-[11.5px]"
            >
              Remove All
            </button>
          </div>
        </div>
      )}

      {/* Footer metadata & settings link */}
      <div
        className="flex items-center justify-between px-4 py-2.5 border-t text-[11px] text-slate-400 shrink-0"
        style={{
          borderColor: 'var(--border)',
          background: 'rgba(10, 12, 22, 0.45)',
        }}
      >
        <span className="mono">
          {DRAWING_TOOL_CATALOG.length} tools · {TOOLBOX_GENERAL_ACTIONS.length} actions
          {TOOLBOX_UNSUPPORTED_ENTRIES.length > 0 ? ` · ${TOOLBOX_UNSUPPORTED_ENTRIES.length} unavailable` : ''}
        </span>
        {onOpenDrawingSettings && (
          <button
            type="button"
            onClick={() => {
              onOpenDrawingSettings();
              onClose();
            }}
            className="inline-flex items-center gap-1.5 text-[11.5px] text-slate-300 hover:text-white"
          >
            <Settings size={12} /> Settings
          </button>
        )}
      </div>
    </div>
  );
};
