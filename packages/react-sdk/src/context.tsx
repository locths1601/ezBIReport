import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { ReportingClient } from '@drp/client';

const ReportingContext = createContext<ReportingClient | null>(null);

export interface ReportingProviderProps {
  client: ReportingClient;
  children: ReactNode;
}

/**
 * Provides a shared ReportingClient instance to all descendant SDK components.
 */
export function ReportingProvider({ client, children }: ReportingProviderProps) {
  return <ReportingContext.Provider value={client}>{children}</ReportingContext.Provider>;
}

export interface DynamicReportProviderProps {
  client?: ReportingClient;
  tenantId?: string;
  token?: string | (() => string | Promise<string>);
  apiUrl?: string;
  children: ReactNode;
}

/**
 * High-level provider accepting tenantId, token, and apiUrl or an existing client.
 * Fulfills target embedding API:
 * <DynamicReportProvider tenantId={tenantId} token={accessToken} apiUrl={apiUrl}>
 */
export function DynamicReportProvider({
  client: propClient,
  token,
  apiUrl,
  children,
}: DynamicReportProviderProps) {
  const resolvedClient = useMemo(() => {
    if (propClient) return propClient;
    const getToken = typeof token === 'function' ? token : () => token ?? '';
    return new ReportingClient({
      baseUrl: apiUrl ?? '',
      getAccessToken: getToken,
    });
  }, [propClient, token, apiUrl]);

  return <ReportingProvider client={resolvedClient}>{children}</ReportingProvider>;
}

/**
 * Resolves the active ReportingClient from props or React context.
 * Throws a descriptive error if neither is provided.
 */
export function useReportingClient(propClient?: ReportingClient): ReportingClient {
  const contextClient = useContext(ReportingContext);
  const resolved = propClient ?? contextClient;
  if (!resolved) {
    throw new Error(
      'A ReportingClient must be provided either via the "client" prop or through a parent <ReportingProvider client={client}> or <DynamicReportProvider>.'
    );
  }
  return resolved;
}

