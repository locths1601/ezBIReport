import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ErrorNotice } from './shared';

export interface ReportingErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode | ((error: Error, retry: () => void) => ReactNode);
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  onReset?: () => void;
}

interface State {
  error: Error | null;
}

/**
 * Catches runtime and rendering errors in embedded reporting components,
 * protecting host applications from cascading failures.
 */
export class ReportingErrorBoundary extends Component<ReportingErrorBoundaryProps, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    this.props.onError?.(error, errorInfo);
  }

  reset = () => {
    this.props.onReset?.();
    this.setState({ error: null });
  };

  override render() {
    const { error } = this.state;
    if (error) {
      if (typeof this.props.fallback === 'function') {
        return this.props.fallback(error, this.reset);
      }
      if (this.props.fallback) {
        return this.props.fallback;
      }
      return (
        <div className="drp-error-boundary-wrap">
          <ErrorNotice error={error} retry={this.reset} />
        </div>
      );
    }
    return this.props.children;
  }
}
