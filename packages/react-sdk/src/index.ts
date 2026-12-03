import type { ReportingClient } from '@drp/client';
import { ReportStudio, type ReportStudioProps } from './studio';
import { DatasetManager, type DatasetManagerProps } from './dataset-manager';

// Core Studio, Manager & Library
export { ReportStudio } from './studio';
export type { ReportStudioProps, StudioRequest } from './studio';
export { ReportViewer, DashboardViewer } from './viewer';
export type { ReportViewerProps, DashboardViewerProps } from './viewer';
export { EmbeddedReport, readEmbedLocation, decodeEmbedClaims } from './embed';
export { EmbedPanel } from './embed-panel';
export { PublishToWebPanel, PublicLinkManager } from './public-links';
export type { PublishToWebPanelProps, PublicLinkManagerProps } from './public-links';
export type { EmbedPanelProps } from './embed-panel';
export type { EmbeddedReportProps, EmbedLocation, EmbedClaims } from './embed';
export { ArtifactLibrary, ArtifactViewerPanel, ReportLibrary } from './library';
export type { ArtifactLibraryProps, ArtifactViewerPanelProps, ReportLibraryProps } from './library';
export { DatasetManager } from './dataset-manager';
export type { DatasetManagerProps } from './dataset-manager';
export { DeleteDialog } from './delete-dialog';
export type { DeleteDialogProps, DeleteOutcome, DeleteTargetKind } from './delete-dialog';
export { DataSourceManager } from './data-source-manager';
export { UserAccessManager } from './user-access-manager';
export type { UserAccessManagerProps } from './user-access-manager';
export { PlatformManager } from './platform-manager';
export type { PlatformManagerProps } from './platform-manager';
export { GroupManager } from './group-manager';
export type { GroupManagerProps } from './group-manager';
export { ApiClientManager } from './api-client-manager';
export type { ApiClientManagerProps } from './api-client-manager';
export { AccessGrants } from './access-grants';
export { ParameterBar } from './parameter-bar';
export { DateField, formatDate, parseDate } from './ui/date-field';
export { GuidedTour, HelpMenu, OnboardingWelcome, DEFAULT_LABELS, loadProgress, saveProgress } from './onboarding';
export type { Tour, TourStep, OnboardingProgress, OnboardingLabels, GuidedTourProps, WelcomeProps, HelpMenuProps } from './onboarding';
export type { DateFieldProps } from './ui/date-field';
export type { DataSourceManagerProps } from './data-source-manager';

import { createElement } from 'react';

// Target Embedded Reporting Components (PRD Section 3.4)
export interface ReportDesignerProps {
  client?: ReportingClient;
  reportId?: string;
  artifactId?: string;
  onSave?: (artifactId: string) => void;
}

export function ReportDesigner({ client, onSave }: ReportDesignerProps) {
  return createElement(ReportStudio, { client, onSaved: onSave });
}

export interface DatasetDesignerProps {
  client?: ReportingClient;
  datasetId?: string;
  onPublished?: (datasetId: string, version: number) => void;
}

export function DatasetDesigner({ client, onPublished }: DatasetDesignerProps) {
  return createElement(DatasetManager, { client, onPublished });
}


// Language (ADR-033)
export { LocaleProvider, SUPPORTED_LOCALES, DEFAULT_LOCALE, defineMessages, describeError, formattersFor, isDrpLocale, resolveLocale, translate, useErrorMessage, useErrorText, useI18n, useT } from './i18n';
export type { DrpLocale, ErrorText, Formatters, I18n, LocaleProviderProps, MessageCatalog, MessageKey, MessageOverrides, Translate } from './i18n';
export { ALL_CATALOGS } from './i18n/catalogs';
export { LanguageSwitcher } from './ui/language-switcher';
export { useVisualText, visualTextFor } from './visuals/visual-text';
export type { VisualText } from './visuals/visual-text';
export type { LanguageSwitcherProps } from './ui/language-switcher';
export { onboardingLabels } from './onboarding';

// Context & Error Boundary
export { ReportingProvider, DynamicReportProvider, useReportingClient } from './context';
export type { ReportingProviderProps, DynamicReportProviderProps } from './context';
export { ReportingErrorBoundary } from './error-boundary';
export type { ReportingErrorBoundaryProps } from './error-boundary';


// Visual Registry & Shared Primitives
export { ResultVisual, Loading, ErrorNotice } from './shared';
export type { ActiveFilter } from './shared';

// Re-exports from @drp/client and @drp/contracts for host convenience
export { ReportingClient, ReportingError } from '@drp/client';
export type { ReportingClientOptions } from '@drp/client';
export type {
  ArtifactDefinition,
  ArtifactResponse,
  DashboardWidget,
  DatasetDefinition,
  DatasetField,
  ExportFormat,
  QueryFilter,
  QueryMeasure,
  QueryRequest,
  QueryResult,
  QuerySort,
  Scalar,
} from '@drp/contracts';
