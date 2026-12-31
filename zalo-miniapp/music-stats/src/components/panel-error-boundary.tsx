import { Component, type ErrorInfo, type ReactNode } from 'react';

interface PanelErrorBoundaryProps {
  /** Human-readable panel name in Vietnamese (e.g. "Vòng đời bài hát", "Yêu thích 15 ngày") */
  label?: string;
  /** Changing this key automatically clears any previous error state (e.g. switching tabs or routes) */
  resetKey?: string | number;
  children: ReactNode;
}

interface PanelErrorBoundaryState {
  hasError: boolean;
  retryCount: number;
}

/**
 * Isolated Error Boundary for Insights tabs and lazy-loaded screens.
 * Prevents a runtime error in one panel/chart from blanking the entire app
 * and offers a clean, accessible recovery action ("Thử lại").
 */
export class PanelErrorBoundary extends Component<PanelErrorBoundaryProps, PanelErrorBoundaryState> {
  state: PanelErrorBoundaryState = { hasError: false, retryCount: 0 };

  static getDerivedStateFromError(): Partial<PanelErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (typeof console !== 'undefined' && console.error) {
      console.error(`[PanelErrorBoundary:${this.props.label || 'panel'}]`, error, info.componentStack);
    }
  }

  componentDidUpdate(prevProps: PanelErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private handleRetry = () => {
    this.setState(prev => ({ hasError: false, retryCount: prev.retryCount + 1 }));
  };

  render() {
    if (this.state.hasError) {
      const target = this.props.label ? `mục ${this.props.label}` : 'nội dung này';
      return (
        <div className="insights-state-box" role="alert" style={{ margin: '12px var(--screen-gutter)' }}>
          <div style={{ marginBottom: 8 }}>Không thể hiển thị {target} lúc này.</div>
          <button
            type="button"
            className="btn-soft"
            style={{ minHeight: 40, padding: '0 16px' }}
            onClick={this.handleRetry}
          >
            Thử lại
          </button>
        </div>
      );
    }
    return <div key={this.state.retryCount} style={{ display: 'contents' }}>{this.props.children}</div>;
  }
}
