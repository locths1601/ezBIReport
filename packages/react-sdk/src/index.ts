import type { ReportingClient } from '@drp/client';
import { ReportStudio, type ReportStudioProps } from './studio';
import { DatasetManager, type DatasetManagerProps } from './dataset-manager';

// Core Studio, Manager & Library
export { ReportStudio } from './studio';
export type { ReportStudioProps } from './studio';
export { ReportViewer, DashboardViewer } from './viewer';
export type { ReportViewerProps, DashboardViewerProps } from './viewer';
export { ArtifactLibrary } from './library';
export type { ArtifactLibraryProps } from './library';
export { DatasetManager } from './dataset-manager';
export type { DatasetManagerProps } from './dataset-manager';
export { DataSourceManager } from './data-source-manager';
export { UserAccessManager } from './user-access-manager';
export type { UserAccessManagerProps } from './user-access-manager';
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
