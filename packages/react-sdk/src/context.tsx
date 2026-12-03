import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { ReportingClient } from '@drp/client';
import { LocaleProvider, type DrpLocale, type MessageOverrides } from './i18n/core';

const ReportingContext = createContext<ReportingClient | null>(null);

export interface ReportingProviderProps {
  client: ReportingClient;
  /** UI language: `en` (default) or `vi` (ADR-033). */
  locale?: DrpLocale;
  /** Optional wording overrides by namespaced key, such as `{ 'library.title': 'Our reports' }`. */
  messages?: MessageOverrides;
  children: ReactNode;
}

/**
 * Provides a shared ReportingClient instance to all descendant SDK components.
 */
export function ReportingProvider({ client, locale, messages, children }: ReportingProviderProps) {
  const content = <ReportingContext.Provider value={client}>{children}</ReportingContext.Provider>;
  // Without a locale the provider adds nothing, so an outer LocaleProvider still applies.
  return locale || messages ? <LocaleProvider locale={locale} messages={messages}>{content}</LocaleProvider> : content;
}

export interface DynamicReportProviderProps {
  client?: ReportingClient;
  tenantId?: string;
  token?: string | (() => string | Promise<string>);
  apiUrl?: string;
  /** UI language: `en` (default) or `vi` (ADR-033). */
  locale?: DrpLocale;
  messages?: MessageOverrides;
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
  locale,
  messages,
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

  return <ReportingProvider client={resolvedClient} locale={locale} messages={messages}>{children}</ReportingProvider>;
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

