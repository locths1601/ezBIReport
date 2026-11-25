import { useEffect, useState } from 'react';
import type { ReportingClient } from '@drp/client';
import type { ArtifactResponse } from '@drp/contracts';
import { ErrorNotice, Loading } from './shared';
import { useReportingClient } from './context';

export interface ArtifactLibraryProps {
  client?: ReportingClient;
  onOpen: (id: string, kind: string, published: boolean) => void;
  allowEditDraft?: boolean;
  refreshKey?: number;
}

export function ArtifactLibrary({ client: propClient, onOpen, allowEditDraft = false, refreshKey = 0 }: ArtifactLibraryProps) {
  const client = useReportingClient(propClient);
  const [stateClient, setStateClient] = useState(client);
  const [artifacts, setArtifacts] = useState<ArtifactResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setStateClient(client);
    setLoading(true); setError(null); setArtifacts([]);
    client.listArtifacts(controller.signal).then(items => { if (!controller.signal.aborted) setArtifacts(items); }).catch(reason => { if (!controller.signal.aborted) setError(reason); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [client, refreshKey, retry]);
  if (loading || stateClient !== client) return <Loading label="Loading saved reports…" />;
  if (error) return <ErrorNotice error={error} retry={() => setRetry(value => value + 1)} />;
  if (!artifacts.length) return <div className="drp-empty drp-empty-compact"><h3>Your library starts here</h3><p>Save a draft, then publish it to share a view.</p></div>;
  return <div className="drp-artifact-list">{artifacts.map(artifact => {
    const published = artifact.publishedVersion !== null;
    const canOpen = published || artifact.definition.kind === 'report' || artifact.definition.kind === 'dashboard';
    const state = published ? `Published v${artifact.publishedVersion}` : 'Draft — open to continue editing';
    return <div key={artifact.id}><button className="drp-artifact-card" onClick={() => onOpen(artifact.id, artifact.definition.kind, published)} disabled={!canOpen}><span className="drp-file-icon">{artifact.definition.kind === 'report' ? '▤' : '▥'}</span><span><strong>{artifact.definition.name}</strong><small>{artifact.definition.kind === 'report' ? 'Report' : 'Dashboard'} · {state}</small></span><span aria-hidden="true">↗</span></button>{/* A published artifact can be opened for editing too (to change it or publish it again on newer dataset versions). */}{allowEditDraft && published && <button className="drp-button drp-button-small" aria-label={`Edit ${artifact.definition.name}`} onClick={() => onOpen(artifact.id, artifact.definition.kind, false)}>{artifact.status === 'draft' ? 'Edit draft' : 'Edit'}</button>}</div>;
  })}</div>;
}
