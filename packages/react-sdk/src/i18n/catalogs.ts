import type { MessageCatalog } from './core';
import { commonMessages } from './messages/common';
import { onboardingMessages } from './messages/onboarding';
import { userAccessManagerMessages } from './messages/userAccessManager';
import { groupManagerMessages } from './messages/groupManager';
import { accessGrantsMessages } from './messages/accessGrants';
import { rolesMessages } from './messages/roles';
import { apiClientManagerMessages } from './messages/apiClientManager';
import { platformManagerMessages } from './messages/platformManager';
import { libraryMessages } from './messages/library';
import { viewerMessages } from './messages/viewer';
import { snapshotMessages } from './messages/snapshot';
import { reportTableMessages } from './messages/reportTable';
import { parameterBarMessages } from './messages/parameterBar';
import { dashboardCanvasMessages } from './messages/dashboardCanvas';
import { echartMessages } from './messages/echart';
import { embedMessages } from './messages/embed';
import { embedPanelMessages } from './messages/embedPanel';
import { publicLinksMessages } from './messages/publicLinks';
import { dataSourceManagerMessages } from './messages/dataSourceManager';
import { datasetManagerMessages } from './messages/datasetManager';
import { excelSnapshotImporterMessages } from './messages/excelSnapshotImporter';
import { visualsMessages } from './messages/visuals';
import { visualDesignerMessages } from './messages/visualDesigner';
import { analysisMessages } from './messages/analysis';
import { reportDesignerMessages } from './messages/reportDesigner';
import { studioMessages } from './messages/studio';
import { derivedMessages } from './messages/derived';
import { deleteDialogMessages } from './messages/deleteDialog';
import { approvedObjectMessages } from './messages/approvedObjects';

/**
 * Every SDK catalog, for the completeness test and for hosts that list keys to override.
 * A new catalog module is added here.
 */
export const ALL_CATALOGS: readonly MessageCatalog[] = [
  commonMessages,
  onboardingMessages,
  userAccessManagerMessages,
  groupManagerMessages,
  accessGrantsMessages,
  rolesMessages,
  apiClientManagerMessages,
  platformManagerMessages,
  libraryMessages,
  viewerMessages,
  snapshotMessages,
  reportTableMessages,
  parameterBarMessages,
  dashboardCanvasMessages,
  echartMessages,
  embedMessages,
  embedPanelMessages,
  publicLinksMessages,
  dataSourceManagerMessages,
  datasetManagerMessages,
  excelSnapshotImporterMessages,
  visualsMessages,
  visualDesignerMessages,
  analysisMessages,
  reportDesignerMessages,
  studioMessages,
  derivedMessages,
  deleteDialogMessages,
  approvedObjectMessages,
] as unknown as readonly MessageCatalog[];
