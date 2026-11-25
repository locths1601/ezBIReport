import { useEffect, useRef, useState } from 'react';
import { OptionSelect } from './ui';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { ApprovedViewSummary, ExcelImportFieldSelection, ExcelImportPreviewResponse, ExcelImportResponse } from '@drp/contracts';
import { ErrorNotice, Loading } from './shared';

type ImportAction = 'inspect' | 'preview' | 'import';

export function ExcelSnapshotImporter({
  client, views, disabled, onImported, onBusyChange,
}: {
  client: ReportingClient;
  views: ApprovedViewSummary[];
  disabled: boolean;
  onImported: (result: ExcelImportResponse) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [sourceId, setSourceId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [sheetName, setSheetName] = useState('');
  const [headerRow, setHeaderRow] = useState('1');
  const [preview, setPreview] = useState<ExcelImportPreviewResponse | null>(null);
  const [types, setTypes] = useState<Record<string, ExcelImportFieldSelection['dataType']>>({});
  const [busy, setBusy] = useState<ImportAction | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    request.current?.abort();
    request.current = null;
    setSourceId(''); setFile(null); setSheetName(''); setHeaderRow('1'); setPreview(null); setTypes({});
    setBusy(null); setError(null); setNotice('');
    onBusyChange(false);
    return () => request.current?.abort();
  }, [client, onBusyChange]);

  function resetPreview() {
    setPreview(null);
    setTypes({});
    setSheetName('');
    setError(null);
    setNotice('');
  }

  function start(action: ImportAction) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(action);
    onBusyChange(true);
    setError(null);
    setNotice('');
    return controller;
  }

  function validHeaderRow() {
    const value = Number(headerRow);
    return Number.isInteger(value) && value >= 1 && value <= 10000;
  }

  async function inspectWorkbook() {
    if (!sourceId || !file || !validHeaderRow()) {
      setError(new Error('Choose an approved source and .xlsx file, and enter a header row from 1 to 10000.'));
      return;
    }
    const controller = start('inspect');
    try {
      const result = await client.previewExcelImport(sourceId, file, '', Number(headerRow), controller.signal);
      if (controller.signal.aborted) return;
      setPreview(result);
      setTypes({});
      setSheetName(result.sheets[0] ?? '');
      setNotice('Workbook checked. Choose a sheet and preview its fields before importing.');
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason);
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) { setBusy(null); onBusyChange(false); }
    }
  }

  async function previewSheet() {
    if (!sourceId || !file || !sheetName || !validHeaderRow()) return;
    const controller = start('preview');
    try {
      const result = await client.previewExcelImport(sourceId, file, sheetName, Number(headerRow), controller.signal);
      if (controller.signal.aborted) return;
      setPreview(result);
      setTypes(Object.fromEntries(result.fields.map(field => [field.id, field.dataType])));
      setNotice('Review the inferred field types and sample rows. The import button remains disabled until this preview succeeds.');
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason);
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) { setBusy(null); onBusyChange(false); }
    }
  }

  async function importSnapshot() {
    if (!sourceId || !file || !preview?.sheetName || preview.rowCount === null || !preview.fields.length) return;
    const fields = preview.fields.map(field => ({ sourceFieldId: field.id, dataType: types[field.id] ?? field.dataType }));
    const controller = start('import');
    try {
      const result = await client.importExcelSnapshot(sourceId, file, preview.sheetName, Number(headerRow), preview.sha256, fields, controller.signal);
      if (controller.signal.aborted) return;
      onImported(result);
      setNotice(`Imported ${result.rowCount.toLocaleString()} rows as snapshot version ${result.snapshotVersion}. Create a dataset draft to publish it.`);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason);
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) { setBusy(null); onBusyChange(false); }
    }
  }

  function recover() {
    if (busy === 'import') return;
    if (preview?.sheetName) void previewSheet();
    else void inspectWorkbook();
  }

  const uploading = busy !== null;
  const hasSheetList = !!preview && !preview.sheetName;
  const hasSchema = !!preview?.sheetName && preview.rowCount !== null;
  const importDisabled = disabled || uploading || !hasSchema || !preview?.fields.length;

  return <section className="drp-excel-import" aria-labelledby="drp-excel-import-title">
    <div className="drp-excel-import-heading"><div><span className="drp-step">EXCEL SNAPSHOT</span><h3 id="drp-excel-import-title">Import an .xlsx workbook</h3><p>Preview and review field types before materializing an immutable tenant snapshot.</p></div></div>
    <div className="drp-excel-import-controls">
      <div>
        <label className="drp-label" htmlFor="drp-excel-source">Approved SQL source</label>
        <OptionSelect aria-label="Approved SQL source" id="drp-excel-source" className="drp-input" value={sourceId} disabled={disabled || uploading || !views.length} onChange={event => { setSourceId(event.target.value); resetPreview(); }}>
          <option value="">Select a source</option>{views.map(view => <option key={view.id} value={view.id}>{view.name}</option>)}
        </OptionSelect>
      </div>
      <div>
        <label className="drp-label" htmlFor="drp-excel-file">Workbook (.xlsx)</label>
        <input id="drp-excel-file" className="drp-input" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={disabled || uploading} onChange={event => { setFile(event.target.files?.[0] ?? null); resetPreview(); }} />
      </div>
      <div>
        <label className="drp-label" htmlFor="drp-excel-header-row">Header row</label>
        <input id="drp-excel-header-row" className="drp-input" type="number" min={1} max={10000} step={1} value={headerRow} disabled={disabled || uploading} onChange={event => { setHeaderRow(event.target.value); resetPreview(); }} />
      </div>
      <button className="drp-button drp-button-small" disabled={disabled || uploading || !sourceId || !file || !validHeaderRow()} onClick={() => void inspectWorkbook()}>
        {busy === 'inspect' ? 'Checking workbook…' : 'Inspect workbook'}
      </button>
    </div>
    {!views.length && <p className="drp-manager-help">Register an approved source view before importing. Connection details stay server-side.</p>}
    {hasSheetList && <div className="drp-excel-sheet">
      <label className="drp-label" htmlFor="drp-excel-sheet">Worksheet</label>
      <OptionSelect aria-label="Worksheet" id="drp-excel-sheet" className="drp-input" value={sheetName} disabled={disabled || uploading} onChange={event => { setSheetName(event.target.value); setPreview(value => value ? { ...value, sheetName: null, rowCount: null, fields: [], sampleRows: [] } : value); setNotice(''); }}>
        {preview.sheets.map(sheet => <option key={sheet} value={sheet}>{sheet}</option>)}
      </OptionSelect>
      <button className="drp-button drp-button-small" disabled={disabled || uploading || !sheetName} onClick={() => void previewSheet()}>
        {busy === 'preview' ? 'Previewing…' : 'Preview selected sheet'}
      </button>
    </div>}
    {uploading && <Loading label={busy === 'import' ? 'Materializing the tenant snapshot…' : 'Validating the workbook…'} />}
    {error !== null && <ErrorNotice error={error} retry={recover} />}
    {notice && <p className="drp-excel-import-notice" role="status">{notice}</p>}
    {hasSchema && <div className="drp-excel-preview">
      <div className="drp-manager-field-heading"><h4>Schema review</h4><span className="drp-muted">{preview.rowCount?.toLocaleString()} rows · {preview.fields.length} fields · SHA-256 verified at import</span></div>
      <div className="drp-excel-fields">{preview.fields.map(field => <div className="drp-excel-field" key={field.id}>
        <div><strong>{field.label}</strong><small>{field.id}{field.nullable ? ' · Nullable' : ''}</small></div>
        <label className="drp-label" htmlFor={`drp-excel-type-${field.id}`}>Data type</label>
        <OptionSelect aria-label={`Data type for ${field.label}`} id={`drp-excel-type-${field.id}`} className="drp-input" value={types[field.id] ?? field.dataType} disabled={disabled || uploading} onChange={event => setTypes(value => ({ ...value, [field.id]: event.target.value as ExcelImportFieldSelection['dataType'] }))}>
          <option value="string">Text</option><option value="integer">Whole number</option><option value="decimal">Decimal</option><option value="date">Date</option>
        </OptionSelect>
      </div>)}</div>
      {preview.sampleRows.length > 0 && <div className="drp-table-wrap drp-excel-samples"><table className="drp-table"><thead><tr>{preview.fields.map(field => <th key={field.id}>{field.label}</th>)}</tr></thead><tbody>{preview.sampleRows.map((row, index) => <tr key={index}>{row.map((value, cell) => <td key={`${index}-${cell}`}>{value || '—'}</td>)}</tr>)}</tbody></table></div>}
      <button className="drp-button" disabled={importDisabled} onClick={() => void importSnapshot()}>{busy === 'import' ? 'Importing snapshot…' : 'Import snapshot'}</button>
    </div>}
    <p className="drp-manager-help">Only actual .xlsx files are accepted. Macro-enabled workbooks, formulas, external links, and files over the configured quota are rejected. Formula cells are never evaluated.</p>
  </section>;
}
