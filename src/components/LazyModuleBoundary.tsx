import React, { Component, Suspense, useState } from 'react';

interface BoundaryProps {
  label?: string;
  fallbackMode?: 'overlay' | 'inline' | 'none';
  onDismiss?: () => void;
  children: React.ReactNode;
}

interface BoundaryState {
  hasError: boolean;
  errorMessage: string;
  retryKey: number;
}

class ModuleErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = {
    hasError: false,
    errorMessage: '',
    retryKey: 0,
  };

  static getDerivedStateFromError(error: Error): Partial<BoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unable to load workspace module chunk.',
    };
  }

  private handleRetry = (): void => {
    this.setState((prev) => ({
      hasError: false,
      errorMessage: '',
      retryKey: prev.retryKey + 1,
    }));
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      const { label = 'Module', onDismiss, fallbackMode = 'overlay' } = this.props;
      if (fallbackMode === 'inline') {
        return (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '12px 16px',
              background: '#0A0D12',
              border: '1px solid #262E3D',
              borderRadius: 6,
              color: '#F0F3F8',
              fontFamily: 'var(--font-sans)',
              fontSize: 13,
            }}
          >
            <span>
              {label} failed to load ({this.state.errorMessage}).
            </span>
            <button
              type="button"
              onClick={this.handleRetry}
              style={{
                padding: '6px 12px',
                borderRadius: 4,
                background: '#1E2532',
                border: '1px solid #3A4559',
                color: '#F0F3F8',
                cursor: 'pointer',
                fontSize: 12,
                fontWeight: 500,
              }}
            >
              Retry
            </button>
          </div>
        );
      }
      return (
        <div
          role="alert"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(5, 7, 11, 0.72)',
            backdropFilter: 'blur(4px)',
          }}
        >
          <div
            style={{
              width: 'min(420px, 92vw)',
              padding: 20,
              borderRadius: 8,
              background: '#0B0F17',
              border: '1px solid #283044',
              color: '#F0F3F8',
              fontFamily: 'var(--font-sans)',
              boxShadow: '0 18px 48px rgba(0,0,0,0.65)',
            }}
          >
            <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8, lineHeight: 1.3 }}>
              {label} could not be loaded
            </div>
            <div style={{ fontSize: 13, color: '#A9B2C3', marginBottom: 16, lineHeight: 1.5 }}>
              {this.state.errorMessage}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              {onDismiss && (
                <button
                  type="button"
                  onClick={onDismiss}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 5,
                    background: 'transparent',
                    border: '1px solid #334155',
                    color: '#CBD5E1',
                    cursor: 'pointer',
                    fontSize: 12.5,
                  }}
                >
                  Close
                </button>
              )}
              <button
                type="button"
                onClick={this.handleRetry}
                style={{
                  padding: '6px 16px',
                  borderRadius: 5,
                  background: '#6D28D9',
                  border: '1px solid #7C3AED',
                  color: '#FFFFFF',
                  cursor: 'pointer',
                  fontSize: 12.5,
                  fontWeight: 600,
                }}
              >
                Retry
              </button>
            </div>
          </div>
        </div>
      );
    }

    return <React.Fragment key={this.state.retryKey}>{this.props.children}</React.Fragment>;
  }
}

export const LazyModuleBoundary: React.FC<BoundaryProps> = ({
  label = 'Workspace module',
  fallbackMode = 'overlay',
  onDismiss,
  children,
}) => {
  const fallback =
    fallbackMode === 'none' ? null : fallbackMode === 'inline' ? (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          minHeight: 72,
          color: '#A9B2C3',
          fontFamily: 'var(--font-sans)',
          fontSize: 12.5,
          letterSpacing: '0.02em',
        }}
      >
        Loading {label}…
      </div>
    ) : (
      <div
        style={{
          position: 'fixed',
          top: 48,
          right: 16,
          zIndex: 9998,
          padding: '8px 16px',
          borderRadius: 6,
          background: '#0C1018',
          border: '1px solid #2A3144',
          color: '#E2E8F0',
          fontFamily: 'var(--font-sans)',
          fontSize: 12.5,
          boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
        }}
      >
        Loading {label}…
      </div>
    );

  return (
    <ModuleErrorBoundary label={label} fallbackMode={fallbackMode} onDismiss={onDismiss}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </ModuleErrorBoundary>
  );
};

export const OpenedOnceGate: React.FC<{
  open: boolean;
  children: React.ReactNode;
}> = ({ open, children }) => {
  const [hasOpened, setHasOpened] = useState(open);
  if (open && !hasOpened) {
    setHasOpened(true);
  }
  if (!hasOpened) return null;
  return <>{children}</>;
};
