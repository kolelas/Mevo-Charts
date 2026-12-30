import React, { useEffect, useMemo, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  ExternalLink,
  GraduationCap,
  Layers,
  PencilRuler,
  Search,
  Sigma,
  Sparkles,
  X,
} from 'lucide-react';
import { BUILTIN_FIB_TEMPLATES, DRAWING_TOOL_CATALOG } from '../../engine/drawings/catalog';
import { IND_CATALOG } from '../../engine/indicators';
import {
  KNOWLEDGE_BASE,
  KNOWLEDGE_DOMAINS,
  KNOWLEDGE_ENTRY_MAP,
  KNOWLEDGE_SOURCE_MAP,
  KNOWLEDGE_SOURCES,
  buildKnowledgeRagPacket,
  getKnowledgeStats,
  SPECIALIST_ROLES,
  type KnowledgeDomainId,
  type KnowledgeEntry,
  type SourceVerificationStatus,
} from '../../engine/knowledge/index';

export type KnowledgeCentreTab =
  | 'overview'
  | 'indicators'
  | 'structure_drawings'
  | 'quant_orderflow'
  | 'sources';

interface KnowledgeCentreModalProps {
  open: boolean;
  initialEntryId?: string | null;
  activeIndicators?: string[];
  headerDockActions?: React.ReactNode;
  onClose: () => void;
  onApplyIndicator?: (indicatorId: string, period?: number) => void;
  onAskAi?: (prompt: string) => void;
}

const VERIFICATION_LABEL: Record<SourceVerificationStatus, { text: string; color: string; bg: string }> = {
  verified_search: {
    text: 'Verified Web Source',
    color: '#34D399',
    bg: 'rgba(52, 211, 153, 0.12)',
  },
  verified_mevo_source: {
    text: 'MEVO Source Code',
    color: '#60A5FA',
    bg: 'rgba(96, 165, 250, 0.12)',
  },
  curated_textbook_reference: {
    text: 'Primary Literature Synthesis',
    color: '#C084FC',
    bg: 'rgba(192, 132, 252, 0.12)',
  },
};

export const KnowledgeCentreModal: React.FC<KnowledgeCentreModalProps> = ({
  open,
  initialEntryId = null,
  activeIndicators = [],
  headerDockActions,
  onClose,
  onApplyIndicator,
  onAskAi,
}) => {
  const [activeTab, setActiveTab] = useState<KnowledgeCentreTab>('overview');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDomain, setSelectedDomain] = useState<KnowledgeDomainId | 'all'>('all');
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(initialEntryId ?? null);

  useEffect(() => {
    if (initialEntryId && KNOWLEDGE_ENTRY_MAP[initialEntryId]) {
      setSelectedEntryId(initialEntryId);
      setActiveTab('overview');
    }
  }, [initialEntryId]);

  const stats = useMemo(() => getKnowledgeStats(), []);

  const ragPreview = useMemo(() => {
    if (!searchQuery.trim()) return null;
    return buildKnowledgeRagPacket(searchQuery, {
      maxResults: 8,
      domainFilter: selectedDomain === 'all' ? undefined : [selectedDomain],
      activeIndicatorIds: activeIndicators,
      hasChartState: activeIndicators.length > 0,
    });
  }, [searchQuery, selectedDomain, activeIndicators]);

  const displayedEntries = useMemo<KnowledgeEntry[]>(() => {
    if (ragPreview) {
      return ragPreview.hits.map((h) => h.entry);
    }
    if (activeTab === 'indicators') {
      return KNOWLEDGE_BASE.filter((e) => e.domain === 'indicators' || e.domain === 'technical_analysis');
    }
    if (activeTab === 'structure_drawings') {
      return KNOWLEDGE_BASE.filter(
        (e) => e.domain === 'market_structure' || e.domain === 'price_action' || e.domain === 'drawings'
      );
    }
    if (activeTab === 'quant_orderflow') {
      return KNOWLEDGE_BASE.filter(
        (e) =>
          e.domain === 'volume_order_flow' ||
          e.domain === 'quantitative_research' ||
          e.domain === 'multi_timeframe' ||
          e.domain === 'strategy_research'
      );
    }
    if (selectedDomain !== 'all') {
      return KNOWLEDGE_BASE.filter((e) => e.domain === selectedDomain);
    }
    return KNOWLEDGE_BASE;
  }, [ragPreview, activeTab, selectedDomain]);

  const selectedEntry = selectedEntryId ? KNOWLEDGE_ENTRY_MAP[selectedEntryId] ?? null : null;

  const drawingFamilies = useMemo(() => {
    const groups = new Map<string, typeof DRAWING_TOOL_CATALOG>();
    for (const tool of DRAWING_TOOL_CATALOG) {
      const list = groups.get(tool.category) ?? [];
      list.push(tool);
      groups.set(tool.category, list);
    }
    return [...groups.entries()];
  }, []);

  if (!open) return null;

  return (
    <div className="modal-bg" role="dialog" aria-modal="true" aria-label="MEVO Knowledge Centre">
      <div
        className="modal"
        style={{
          width: 'min(1140px, 96vw)',
          height: 'min(820px, 90vh)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          className="modal-hdr"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            borderBottom: '1px solid var(--border)',
            padding: '10px 14px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <div
              style={{
                width: 28,
                height: 28,
                borderRadius: 6,
                background: 'rgba(139, 92, 246, 0.16)',
                border: 'none',
                boxShadow: 'inset 0 1px 0 rgba(167, 139, 250, 0.32)',
                display: 'grid',
                placeItems: 'center',
                color: '#A78BFA',
                flexShrink: 0,
              }}
            >
              <GraduationCap size={15} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                MEVO Knowledge Centre &amp; Research Specification
              </div>
              <div className="mono" style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                {stats.totalDomains} Domains · {stats.totalEntries} Verified Entries · {SPECIALIST_ROLES.length}{' '}
                Specialist Roles · {stats.totalSources} Cited Sources
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {headerDockActions}
            <button
              type="button"
              className="btn-icon"
              onClick={onClose}
              aria-label="Close Knowledge Centre"
              title="Close"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Navigation + Hybrid RAG Search Bar */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '8px 14px',
            borderBottom: '1px solid var(--border)',
            background: 'var(--surface-panel)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {[
              { id: 'overview' as const, label: 'All Domains', icon: <BookOpen size={13} /> },
              { id: 'indicators' as const, label: `Indicators (${IND_CATALOG.length})`, icon: <Sigma size={13} /> },
              {
                id: 'structure_drawings' as const,
                label: `Structure & Drawings (${DRAWING_TOOL_CATALOG.length})`,
                icon: <PencilRuler size={13} />,
              },
              { id: 'quant_orderflow' as const, label: 'Quant, Flow & Strategy', icon: <Layers size={13} /> },
              { id: 'sources' as const, label: `Sources (${KNOWLEDGE_SOURCES.length})`, icon: <BookMarked size={13} /> },
            ].map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                    setSelectedEntryId(null);
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '5px 10px',
                    borderRadius: 6,
                    fontSize: 11.5,
                    fontWeight: isActive ? 600 : 500,
                    cursor: 'pointer',
                    border: 'none',
                    background: isActive ? 'rgba(139,92,246,0.22)' : 'rgba(255,255,255,0.03)',
                    boxShadow: isActive ? 'inset 0 1px 0 rgba(196,181,253,0.38)' : 'var(--glass-specular-soft)',
                    color: isActive ? '#E9D5FF' : 'var(--text-secondary)',
                  }}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 8px',
              borderRadius: 6,
              border: 'none',
              boxShadow: 'var(--glass-specular-soft)',
              background: 'var(--bg-primary)',
              minWidth: 260,
              flex: '0 1 320px',
            }}
          >
            <Search size={13} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search concepts, BB σ, VWAP vs EMA, BOS/CHoCH..."
              aria-label="Search Knowledge Centre"
              style={{
                background: 'transparent',
                border: 'none',
                outline: 'none',
                color: 'var(--text-primary)',
                fontSize: 12,
                width: '100%',
              }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-tertiary)',
                  cursor: 'pointer',
                  fontSize: 11,
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div
          className="modal-body"
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: selectedEntry ? '1fr 420px' : '1fr',
            overflow: 'hidden',
            padding: 0,
          }}
        >
          {/* Left Main Column */}
          <div style={{ overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* Live RAG Routing & Evidence Strip when searching */}
            {ragPreview && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  border: 'none',
                  boxShadow: 'inset 0 1px 0 rgba(167,139,250,0.3)',
                  background: 'rgba(139,92,246,0.1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 5,
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#DDD6FE' }}>
                    Specialist Route: {ragPreview.specialistPlan.primaryRole.title}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span
                      className="mono"
                      style={{
                        fontSize: 10.5,
                        padding: '2px 7px',
                        borderRadius: 4,
                        border: 'none',
                        background: 'rgba(52,211,153,0.14)',
                        color: '#6EE7B7',
                      }}
                    >
                      {ragPreview.evidenceAssessment.level}
                    </span>
                    {onAskAi && (
                      <button
                        type="button"
                        onClick={() => {
                          onAskAi(searchQuery);
                          onClose();
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '3px 8px',
                          borderRadius: 5,
                          fontSize: 11,
                          background: 'rgba(139,92,246,0.24)',
                          border: 'none',
                          boxShadow: 'inset 0 1px 0 rgba(196,181,253,0.3)',
                          color: '#E9D5FF',
                          cursor: 'pointer',
                        }}
                      >
                        <Sparkles size={11} />
                        Ask MEVO AI
                      </button>
                    )}
                  </div>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  {ragPreview.evidenceAssessment.basisSummary}
                </div>
              </div>
            )}

            {/* Domain Filter Chips on Overview */}
            {activeTab === 'overview' && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <button
                  type="button"
                  onClick={() => setSelectedDomain('all')}
                  style={{
                    padding: '4px 9px',
                    borderRadius: 5,
                    fontSize: 11,
                    cursor: 'pointer',
                    border: 'none',
                    background: selectedDomain === 'all' ? 'rgba(139,92,246,0.22)' : 'var(--surface-card)',
                    boxShadow: selectedDomain === 'all' ? 'inset 0 1px 0 rgba(196,181,253,0.35)' : 'var(--glass-specular-soft)',
                    color: selectedDomain === 'all' ? '#E9D5FF' : 'var(--text-secondary)',
                  }}
                >
                  All Domains ({stats.totalEntries})
                </button>
                {KNOWLEDGE_DOMAINS.map((dom) => {
                  const active = selectedDomain === dom.id;
                  return (
                    <button
                      key={dom.id}
                      type="button"
                      onClick={() => setSelectedDomain(dom.id)}
                      style={{
                        padding: '4px 9px',
                        borderRadius: 5,
                        fontSize: 11,
                        cursor: 'pointer',
                        border: 'none',
                        background: active ? 'rgba(139,92,246,0.22)' : 'var(--surface-card)',
                        boxShadow: active ? 'inset 0 1px 0 rgba(196,181,253,0.35)' : 'var(--glass-specular-soft)',
                        color: active ? '#E9D5FF' : 'var(--text-secondary)',
                      }}
                    >
                      {dom.code}. {dom.shortLabel} ({stats.countsByDomain[dom.id]})
                    </button>
                  );
                })}
              </div>
            )}

            {/* Sources Registry Tab */}
            {activeTab === 'sources' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Authoritative references backing MEVO Knowledge Centre. Every non-codebase source uses original conceptual synthesis (zero scraped copyrighted text).
                </div>
                {KNOWLEDGE_SOURCES.map((src) => {
                  const badge = VERIFICATION_LABEL[src.verificationStatus];
                  const isExternal = src.sourceUrl.startsWith('http');
                  return (
                    <div
                      key={src.id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 8,
                        border: 'none',
                        boxShadow: 'var(--glass-specular-soft)',
                        background: 'var(--surface-card)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                        <div>
                          <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                            {src.title}
                          </div>
                          <div className="mono" style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 2 }}>
                            {src.publisherOrAuthor} · Verified {src.lastVerifiedDate}
                          </div>
                        </div>
                        <span
                          className="mono"
                          style={{
                            fontSize: 10,
                            padding: '2px 6px',
                            borderRadius: 4,
                            color: badge.color,
                            background: badge.bg,
                            border: 'none',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {badge.text}
                        </span>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                        {src.reliabilityNotes}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 11 }}>
                        <span style={{ color: 'var(--text-tertiary)' }}>Policy: {src.usagePolicyNote}</span>
                        {isExternal ? (
                          <a
                            href={src.sourceUrl}
                            target="_blank"
                            rel="noreferrer noopener"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#93C5FD', textDecoration: 'none' }}
                          >
                            <span>Reference Link</span>
                            <ExternalLink size={11} />
                          </a>
                        ) : (
                          <span className="mono" style={{ color: '#93C5FD' }}>
                            {src.sourceUrl.replace('file://', '')}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
                {/* Indicators Tab Quick Catalog Matrix */}
                {activeTab === 'indicators' && !searchQuery && (
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 8,
                      border: 'none',
                      boxShadow: 'var(--glass-specular-soft)',
                      background: 'var(--surface-panel)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
                      Built-In Indicator Catalog ({IND_CATALOG.length} Live Calculations)
                    </div>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(225px, 1fr))',
                        gap: 8,
                      }}
                    >
                      {IND_CATALOG.map((ind) => {
                        const isChartActive = activeIndicators.includes(ind.id);
                        return (
                          <div
                            key={ind.id}
                            style={{
                              padding: '8px 10px',
                              borderRadius: 6,
                              border: 'none',
                              boxShadow: isChartActive ? 'inset 0 1px 0 rgba(46,196,182,0.45)' : 'var(--glass-specular-soft)',
                              background: isChartActive ? 'rgba(46,196,182,0.08)' : 'var(--surface-card)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 4,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
                                {ind.name}
                              </span>
                              <span className="mono" style={{ fontSize: 10, color: ind.color }}>
                                {ind.cat} · p={ind.period || 'auto'}
                              </span>
                            </div>
                            <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {ind.spec?.formula || ind.full}
                            </div>
                            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                              {onApplyIndicator && (
                                <button
                                  type="button"
                                  onClick={() => onApplyIndicator(ind.id, ind.period || undefined)}
                                  style={{
                                    padding: '2px 7px',
                                    borderRadius: 4,
                                    fontSize: 10.5,
                                    background: 'rgba(46,196,182,0.16)',
                                    border: 'none',
                                    color: '#5EEAD4',
                                    cursor: 'pointer',
                                  }}
                                >
                                  Apply to Chart
                                </button>
                              )}
                              {onAskAi && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onAskAi(`Explain how MEVO computes ${ind.name} (${ind.id}) and any differences from TradingView.`);
                                    onClose();
                                  }}
                                  style={{
                                    padding: '2px 7px',
                                    borderRadius: 4,
                                    fontSize: 10.5,
                                    background: 'rgba(255,255,255,0.04)',
                                    border: 'none',
                                    color: 'var(--text-secondary)',
                                    cursor: 'pointer',
                                  }}
                                >
                                  Ask AI
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Structure & Drawings Catalog Summary */}
                {activeTab === 'structure_drawings' && !searchQuery && (
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 8,
                      border: 'none',
                      boxShadow: 'var(--glass-specular-soft)',
                      background: 'var(--surface-panel)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
                      MEVO Drawing Geometry Catalog ({DRAWING_TOOL_CATALOG.length} Implemented Tools) &amp; Fib Presets
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {BUILTIN_FIB_TEMPLATES.map((tpl) => (
                        <div
                          key={tpl.id}
                          style={{
                            padding: '5px 8px',
                            borderRadius: 5,
                            border: 'none',
                            boxShadow: 'var(--glass-specular-soft)',
                            background: 'var(--surface-card)',
                            fontSize: 11,
                          }}
                        >
                          <strong style={{ color: 'var(--text-primary)' }}>{tpl.name}:</strong>{' '}
                          <span className="mono" style={{ color: 'var(--text-tertiary)' }}>
                            {tpl.levels.map((l) => l.ratio).join(', ')}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 }}>
                      {drawingFamilies.map(([family, tools]) => (
                        <div
                          key={family}
                          style={{
                            padding: '8px 10px',
                            borderRadius: 6,
                            border: 'none',
                            boxShadow: 'var(--glass-specular-soft)',
                            background: 'var(--surface-card)',
                          }}
                        >
                          <div style={{ fontSize: 11.5, fontWeight: 600, color: '#DDD6FE', textTransform: 'capitalize', marginBottom: 4 }}>
                            {family} ({tools.length})
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                            {tools.map((t) => t.name).join(' · ')}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Knowledge Cards */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {displayedEntries.length === 0 ? (
                    <div
                      style={{
                        padding: 24,
                        textAlign: 'center',
                        borderRadius: 8,
                        border: 'none',
                        background: 'rgba(255,255,255,0.02)',
                        boxShadow: 'var(--glass-specular-soft)',
                        color: 'var(--text-tertiary)',
                        fontSize: 12.5,
                      }}
                    >
                      No Knowledge Centre entries matched "{searchQuery}". Try searching an indicator (`rsi`, `bb`, `vwap`), structure term (`bos`, `fvg`), or quant formula (`kurtosis`, `walk forward`).
                    </div>
                  ) : (
                    displayedEntries.map((entry) => {
                      const isSelected = selectedEntryId === entry.id;
                      const domMeta = KNOWLEDGE_DOMAINS.find((d) => d.id === entry.domain);
                      const hitMeta = ragPreview?.hits.find((h) => h.entry.id === entry.id);
                      return (
                        <div
                          key={entry.id}
                          style={{
                            padding: '10px 12px',
                            borderRadius: 8,
                            border: 'none',
                            boxShadow: isSelected ? 'inset 0 1px 0 rgba(167,139,250,0.45)' : 'var(--glass-specular-soft)',
                            background: isSelected ? 'rgba(139,92,246,0.14)' : 'var(--surface-card)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                            <button
                              type="button"
                              onClick={() => setSelectedEntryId(entry.id)}
                              style={{
                                background: 'transparent',
                                border: 'none',
                                padding: 0,
                                textAlign: 'left',
                                cursor: 'pointer',
                                color: 'var(--text-primary)',
                                fontSize: 13,
                                fontWeight: 600,
                              }}
                            >
                              {entry.title}
                            </button>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                              {hitMeta && (
                                <span className="mono" style={{ fontSize: 10.5, color: '#6EE7B7' }}>
                                  rel {hitMeta.normalizedScore}
                                </span>
                              )}
                              <span
                                className="mono"
                                style={{
                                  fontSize: 10,
                                  padding: '2px 6px',
                                  borderRadius: 4,
                                  border: 'none',
                                  background: 'rgba(255,255,255,0.04)',
                                  color: 'var(--text-tertiary)',
                                }}
                              >
                                {domMeta?.shortLabel || entry.domain}
                              </span>
                            </div>
                          </div>

                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                            {entry.summary}
                          </div>

                          {entry.formula && (
                            <div
                              className="mono"
                              style={{
                                fontSize: 11,
                                color: '#93C5FD',
                                background: 'rgba(59, 130, 246, 0.08)',
                                padding: '4px 8px',
                                borderRadius: 4,
                                overflowX: 'auto',
                              }}
                            >
                              {entry.formula}
                            </div>
                          )}

                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 2 }}>
                            <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-tertiary)' }}>
                              {entry.sourceIds.map((sid) => KNOWLEDGE_SOURCE_MAP[sid]?.publisherOrAuthor || sid).join(' · ')}
                            </div>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button
                                type="button"
                                onClick={() => setSelectedEntryId(entry.id)}
                                style={{
                                  padding: '3px 8px',
                                  borderRadius: 4,
                                  fontSize: 11,
                                  border: 'none',
                                  background: 'rgba(255,255,255,0.05)',
                                  color: 'var(--text-secondary)',
                                  cursor: 'pointer',
                                }}
                              >
                                Inspect Details
                              </button>
                              {onAskAi && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onAskAi(`Explain "${entry.title}" with MEVO formulas and limitations.`);
                                    onClose();
                                  }}
                                  style={{
                                    padding: '3px 8px',
                                    borderRadius: 4,
                                    fontSize: 11,
                                    border: 'none',
                                    background: 'rgba(139,92,246,0.18)',
                                    color: '#DDD6FE',
                                    cursor: 'pointer',
                                  }}
                                >
                                  Ask AI
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>

          {/* Right Inspector Drawer when an Entry is Selected */}
          {selectedEntry && (
            <div
              style={{
                borderLeft: '1px solid var(--border)',
                background: 'var(--surface-panel)',
                overflowY: 'auto',
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                  {selectedEntry.title}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEntryId(null)}
                  className="btn-icon"
                  aria-label="Close entry inspector"
                >
                  <X size={14} />
                </button>
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                {selectedEntry.conceptExplanation}
              </div>

              {selectedEntry.formula && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-tertiary)', textTransform: 'uppercase' }}>
                    Exact Formula
                  </div>
                  <div
                    className="mono"
                    style={{
                      fontSize: 11,
                      padding: '6px 8px',
                      borderRadius: 5,
                      border: 'none',
                      boxShadow: 'var(--glass-specular-soft)',
                      background: 'var(--bg-primary)',
                      color: '#93C5FD',
                    }}
                  >
                    {selectedEntry.formula}
                  </div>
                </div>
              )}

              {selectedEntry.defaultParameters && (
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  <strong>MEVO Defaults:</strong>{' '}
                  <span className="mono">{selectedEntry.defaultParameters}</span>
                </div>
              )}

              {selectedEntry.mevoImplementationNotes && (
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: 6,
                    border: 'none',
                    boxShadow: 'inset 0 1px 0 rgba(96, 165, 250, 0.28)',
                    background: 'rgba(96, 165, 250, 0.1)',
                    fontSize: 11.5,
                    color: '#DBEAFE',
                    lineHeight: 1.45,
                  }}
                >
                  <strong>MEVO Codebase Behavior:</strong> {selectedEntry.mevoImplementationNotes}
                </div>
              )}

              {selectedEntry.competingConventions && (
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                  <strong>Competing Conventions:</strong> {selectedEntry.competingConventions}
                </div>
              )}

              {selectedEntry.commonMisinterpretations.length > 0 && (
                <div>
                  <div className="mono" style={{ fontSize: 10.5, color: '#FCA5A5', textTransform: 'uppercase', marginBottom: 4 }}>
                    Common Misinterpretations
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 16, fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                    {selectedEntry.commonMisinterpretations.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {selectedEntry.limitations.length > 0 && (
                <div>
                  <div className="mono" style={{ fontSize: 10.5, color: '#FCD34D', textTransform: 'uppercase', marginBottom: 4 }}>
                    Limitations &amp; Uncertainties
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 16, fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                    {selectedEntry.limitations.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {selectedEntry.relatedIndicatorIds && selectedEntry.relatedIndicatorIds.length > 0 && onApplyIndicator && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {selectedEntry.relatedIndicatorIds.map((indId) => (
                    <button
                      key={indId}
                      type="button"
                      onClick={() => onApplyIndicator(indId)}
                      style={{
                        padding: '4px 8px',
                        borderRadius: 5,
                        fontSize: 11,
                        border: 'none',
                        background: 'rgba(46,196,182,0.16)',
                        color: '#5EEAD4',
                        cursor: 'pointer',
                      }}
                    >
                      + Apply {indId.toUpperCase()} to Chart
                    </button>
                  ))}
                </div>
              )}

              {selectedEntry.relatedEntryIds.length > 0 && (
                <div>
                  <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-tertiary)', textTransform: 'uppercase', marginBottom: 4 }}>
                    Related Entries
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {selectedEntry.relatedEntryIds.map((rid) => {
                      const rel = KNOWLEDGE_ENTRY_MAP[rid];
                      if (!rel) return null;
                      return (
                        <button
                          key={rid}
                          type="button"
                          onClick={() => setSelectedEntryId(rid)}
                          style={{
                            padding: '3px 7px',
                            borderRadius: 4,
                            fontSize: 11,
                            border: 'none',
                            boxShadow: 'var(--glass-specular-soft)',
                            background: 'var(--surface-card)',
                            color: '#DDD6FE',
                            cursor: 'pointer',
                          }}
                        >
                          {rel.title}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-tertiary)', textTransform: 'uppercase', marginBottom: 4 }}>
                  Authoritative Sources
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {selectedEntry.sourceIds.map((sid) => {
                    const src = KNOWLEDGE_SOURCE_MAP[sid];
                    if (!src) return null;
                    return (
                      <div key={sid} style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                        • {src.title}{' '}
                        <span className="mono" style={{ color: 'var(--text-tertiary)' }}>
                          ({src.publisherOrAuthor})
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
