import type { AdminAccessCatalog, AdminArtifactGrant, AdminDatasetGrant } from '@drp/contracts';
import { useT } from './i18n/core';
import { accessGrantsMessages } from './i18n/messages/accessGrants';

type ArtifactRight = keyof Omit<AdminArtifactGrant, 'artifactId'>;
const ALL_RIGHTS: ArtifactRight[] = ['canRead', 'canExecute', 'canExport', 'canEdit', 'canPublish'];
const NONE: Omit<AdminArtifactGrant, 'artifactId'> = { canRead: false, canEdit: false, canPublish: false, canExecute: false, canExport: false };

export interface AccessGrantsProps {
  catalog: AdminAccessCatalog;
  datasets: AdminDatasetGrant[];
  artifacts: AdminArtifactGrant[];
  disabled?: boolean;
  /** Report rights offered; API clients only open, run and export. */
  rights?: ArtifactRight[];
  onChange: (next: { datasets: AdminDatasetGrant[]; artifacts: AdminArtifactGrant[] }) => void;
}

/** Dataset and report grants with implied rights: using a dataset implies seeing it; run, export, edit and publish imply open; export implies run. */
export function AccessGrants({ catalog, datasets, artifacts, disabled, rights = ALL_RIGHTS, onChange }: AccessGrantsProps) {
  const t = useT(accessGrantsMessages);
  const datasetGrant = (id: string): AdminDatasetGrant => datasets.find(item => item.datasetId === id) ?? { datasetId: id, canRead: false, canQuery: false };
  const artifactGrant = (id: string): AdminArtifactGrant => artifacts.find(item => item.artifactId === id) ?? { artifactId: id, ...NONE };

  function setDataset(id: string, patch: Partial<AdminDatasetGrant>) {
    const next = { ...datasetGrant(id), ...patch };
    if (patch.canQuery) next.canRead = true;
    if (patch.canRead === false) next.canQuery = false;
    onChange({ datasets: [...datasets.filter(item => item.datasetId !== id), ...(next.canRead ? [next] : [])], artifacts });
  }
  function setArtifact(id: string, patch: Partial<AdminArtifactGrant>) {
    const next = { ...artifactGrant(id), ...patch };
    if (patch.canEdit || patch.canPublish || patch.canExecute || patch.canExport) next.canRead = true;
    if (patch.canExport) next.canExecute = true;
    if (patch.canRead === false) Object.assign(next, NONE);
    if (patch.canExecute === false) next.canExport = false;
    const any = ALL_RIGHTS.some(right => next[right]);
    onChange({ datasets, artifacts: [...artifacts.filter(item => item.artifactId !== id), ...(any ? [next] : [])] });
  }

  // "Grant all" lists every catalogued resource explicitly; the platform has no role that implies access (docs/AUTH.md).
  const allDatasets = (): AdminDatasetGrant[] => catalog.datasets.map(dataset => ({ datasetId: dataset.id, canRead: true, canQuery: true }));
  const allArtifacts = (): AdminArtifactGrant[] => catalog.artifacts.map(artifact => {
    const grant: AdminArtifactGrant = { artifactId: artifact.id, ...NONE, canRead: true };
    for (const right of rights) grant[right] = true;
    return grant;
  });
  const everyDataset = catalog.datasets.every(dataset => { const grant = datasetGrant(dataset.id); return grant.canRead && grant.canQuery; });
  const everyArtifact = catalog.artifacts.every(artifact => { const grant = artifactGrant(artifact.id); return grant.canRead && rights.every(right => grant[right]); });

  return <div className="drp-access-grants-grid">
    <fieldset className="drp-access-group" disabled={disabled}><legend>{t('datasets')}</legend>
      {catalog.datasets.length ? <div className="drp-access-actions">
        <button type="button" className="drp-button drp-button-small" aria-label={t('grantAllDatasets')} disabled={everyDataset} onClick={() => onChange({ datasets: allDatasets(), artifacts })}>{t('grantAll')}</button>
        <button type="button" className="drp-button drp-button-small" aria-label={t('clearAllDatasets')} disabled={!datasets.length} onClick={() => onChange({ datasets: [], artifacts })}>{t('clear')}</button>
      </div> : null}
      {catalog.datasets.length ? <div className="drp-access-table-scroll"><table className="drp-access-table"><thead><tr><th scope="col">{t('dataset')}</th><th scope="col">{t('canSee')}</th><th scope="col">{t('canUse')}</th></tr></thead><tbody>
        {catalog.datasets.map(dataset => { const grant = datasetGrant(dataset.id); return <tr key={dataset.id}><th scope="row">{dataset.name}<small>{dataset.id}</small></th>
          <td><input type="checkbox" aria-label={t('canSeeFor', { name: dataset.name })} checked={grant.canRead} onChange={event => setDataset(dataset.id, { canRead: event.target.checked })} /></td>
          <td><input type="checkbox" aria-label={t('canUseFor', { name: dataset.name })} checked={grant.canQuery} onChange={event => setDataset(dataset.id, { canQuery: event.target.checked })} /></td></tr>; })}
      </tbody></table></div> : <p className="drp-muted">{t('noDatasets')}</p>}
    </fieldset>
    <fieldset className="drp-access-group" disabled={disabled}><legend>{t('reports')}</legend>
      {catalog.artifacts.length ? <div className="drp-access-actions">
        <button type="button" className="drp-button drp-button-small" aria-label={t('grantAllReports')} disabled={everyArtifact} onClick={() => onChange({ datasets, artifacts: allArtifacts() })}>{t('grantAll')}</button>
        <button type="button" className="drp-button drp-button-small" aria-label={t('clearAllReports')} disabled={!artifacts.length} onClick={() => onChange({ datasets, artifacts: [] })}>{t('clear')}</button>
      </div> : null}
      {catalog.artifacts.length ? <div className="drp-access-table-scroll"><table className="drp-access-table"><thead><tr><th scope="col">{t('report')}</th>{rights.map(right => <th key={right} scope="col">{t(`right.${right}`)}</th>)}</tr></thead><tbody>
        {catalog.artifacts.map(artifact => { const grant = artifactGrant(artifact.id); return <tr key={artifact.id}><th scope="row">{artifact.name}<small>{artifact.kind === 'dashboard' ? t('dashboard') : t('report')}</small></th>
          {rights.map(right => <td key={right}><input type="checkbox" aria-label={t(`rightFor.${right}`, { name: artifact.name })} checked={grant[right]} onChange={event => setArtifact(artifact.id, { [right]: event.target.checked })} /></td>)}</tr>; })}
      </tbody></table></div> : <p className="drp-muted">{t('noReports')}</p>}
    </fieldset>
  </div>;
}
