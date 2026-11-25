// @vitest-environment jsdom
import { Component, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReportingClient } from '@drp/client';
import { ReportingProvider, DynamicReportProvider, useReportingClient } from './context';
import { ReportingErrorBoundary } from './error-boundary';
import { ReportDesigner, DashboardViewer, DatasetDesigner } from './index';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const mockClientA = { baseUrl: 'http://api-a' } as unknown as ReportingClient;
const mockClientB = { baseUrl: 'http://api-b' } as unknown as ReportingClient;

function TestConsumer({ client }: { client?: ReportingClient }) {
  const resolved = useReportingClient(client);
  return <div data-testid="resolved-client">{(resolved as any).baseUrl}</div>;
}

class CrashingComponent extends Component<{ shouldCrash: boolean; children: ReactNode }> {
  override render() {
    if (this.props.shouldCrash) {
      throw new Error('Explosion in embedded component');
    }
    return this.props.children;
  }
}

describe('ReportingProvider & useReportingClient', () => {
  it('resolves client from ReportingProvider context when no prop is given', () => {
    render(
      <ReportingProvider client={mockClientA}>
        <TestConsumer />
      </ReportingProvider>
    );
    expect(screen.getByTestId('resolved-client').textContent).toBe('http://api-a');
  });

  it('prefers explicit prop client over context client', () => {
    render(
      <ReportingProvider client={mockClientA}>
        <TestConsumer client={mockClientB} />
      </ReportingProvider>
    );
    expect(screen.getByTestId('resolved-client').textContent).toBe('http://api-b');
  });

  it('throws descriptive error when neither prop nor context is provided', () => {
    // Suppress console.error from React's error boundary
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<TestConsumer />)).toThrow(
      /A ReportingClient must be provided either via the "client" prop/
    );
    consoleError.mockRestore();
  });
});

describe('ReportingErrorBoundary', () => {
  it('renders children when no error occurs', () => {
    render(
      <ReportingErrorBoundary>
        <div>Safe content</div>
      </ReportingErrorBoundary>
    );
    expect(screen.getByText('Safe content')).toBeTruthy();
  });

  it('catches render error, calls onError, and displays default ErrorNotice fallback', () => {
    const onError = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ReportingErrorBoundary onError={onError}>
        <CrashingComponent shouldCrash={true}>
          <div>Hidden</div>
        </CrashingComponent>
      </ReportingErrorBoundary>
    );

    expect(screen.queryByText('Hidden')).toBeNull();
    expect(screen.getByText('Explosion in embedded component')).toBeTruthy();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0].message).toBe('Explosion in embedded component');

    consoleError.mockRestore();
  });

  it('renders custom ReactNode fallback when provided', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ReportingErrorBoundary fallback={<div>Custom host fallback</div>}>
        <CrashingComponent shouldCrash={true}>
          <div>Hidden</div>
        </CrashingComponent>
      </ReportingErrorBoundary>
    );

    expect(screen.getByText('Custom host fallback')).toBeTruthy();
    consoleError.mockRestore();
  });

  it('renders function fallback and triggers onReset when retry is invoked', () => {
    const onReset = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { rerender } = render(
      <ReportingErrorBoundary
        onReset={onReset}
        fallback={(error, retry) => (
          <div>
            <span>Error: {error.message}</span>
            <button onClick={retry}>Retry Action</button>
          </div>
        )}
      >
        <CrashingComponent shouldCrash={true}>
          <div>Restored</div>
        </CrashingComponent>
      </ReportingErrorBoundary>
    );

    expect(screen.getByText('Error: Explosion in embedded component')).toBeTruthy();

    // Rerender with shouldCrash=false so that when retry is clicked, it successfully renders
    rerender(
      <ReportingErrorBoundary
        onReset={onReset}
        fallback={(error, retry) => (
          <div>
            <span>Error: {error.message}</span>
            <button onClick={retry}>Retry Action</button>
          </div>
        )}
      >
        <CrashingComponent shouldCrash={false}>
          <div>Restored</div>
        </CrashingComponent>
      </ReportingErrorBoundary>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Retry Action' }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Restored')).toBeTruthy();

    consoleError.mockRestore();
  });
});

describe('DynamicReportProvider & Target Components', () => {
  it('initializes ReportingClient automatically from apiUrl and string token', () => {
    render(
      <DynamicReportProvider apiUrl="https://reporting.example.com" token="test-token-123">
        <TestConsumer />
      </DynamicReportProvider>
    );
    expect(screen.getByTestId('resolved-client').textContent).toBe('https://reporting.example.com');
  });

  it('initializes ReportingClient with dynamic token callback', async () => {
    const tokenFn = vi.fn().mockResolvedValue('async-token');
    render(
      <DynamicReportProvider apiUrl="https://async.example.com" token={tokenFn}>
        <TestConsumer />
      </DynamicReportProvider>
    );
    expect(screen.getByTestId('resolved-client').textContent).toBe('https://async.example.com');
  });

  it('exports ReportDesigner, DashboardViewer, and DatasetDesigner as callable components', () => {
    expect(typeof ReportDesigner).toBe('function');
    expect(typeof DashboardViewer).toBe('function');
    expect(typeof DatasetDesigner).toBe('function');
  });
});


