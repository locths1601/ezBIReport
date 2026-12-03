import { useEffect, useId, useState } from 'react';
import { DateField } from './ui/date-field';
import type { DatasetDefinition, DatasetParameter, ParameterValue } from '@drp/contracts';
import { translate, useT, type DrpLocale } from './i18n/core';
import { parameterBarMessages } from './i18n/messages/parameterBar';

/**
 * ADR-024: procedure parameters viewers may change. Values are keyed by parameter name
 * (case-insensitive), so one input serves every dataset of a dashboard that declares it.
 */
export type ParameterValues = Record<string, string>;

const keyOf = (name: string) => name.toLowerCase();

/** The parameters of the datasets a report or dashboard uses, one per name, in first-seen order. */
export function parametersOf(datasets: readonly (DatasetDefinition | undefined)[]): DatasetParameter[] {
  const seen = new Map<string, DatasetParameter>();
  for (const dataset of datasets) for (const parameter of dataset?.parameters ?? []) if (!seen.has(keyOf(parameter.name))) seen.set(keyOf(parameter.name), parameter);
  return [...seen.values()];
}

/** The values a query on this dataset carries: only parameters it declares, only when the viewer chose some. */
export function parameterValuesFor(dataset: DatasetDefinition | undefined, values: ParameterValues | null): ParameterValue[] | undefined {
  if (!values || !dataset?.parameters?.length) return undefined;
  const chosen = dataset.parameters.flatMap(parameter => {
    const value = values[keyOf(parameter.name)];
    return value === undefined ? [] : [{ name: parameter.name, value }];
  });
  return chosen.length ? chosen : undefined;
}

/** Why a value would be refused, in the words a viewer reads, or null when it is fine. */
export function parameterProblem(parameter: DatasetParameter, value: string, locale: DrpLocale = 'en'): string | null {
  const say = (key: 'tooLong' | 'chooseDate' | 'wholeNumber' | 'decimal') => translate(parameterBarMessages, locale, key, { label: parameter.label });
  if (value.length > 4000 || /[\u0000-\u001f\u007f]/.test(value)) return say('tooLong');
  switch (parameter.dataType) {
    case 'date': return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? null : say('chooseDate');
    case 'integer': return /^-?\d{1,18}$/.test(value) ? null : say('wholeNumber');
    case 'decimal': return /^-?\d+(\.\d+)?$/.test(value) ? null : say('decimal');
    default: return null;
  }
}

export interface ParameterBarProps {
  parameters: DatasetParameter[];
  /** The values in use; null means every parameter uses its default. */
  applied: ParameterValues | null;
  disabled?: boolean;
  busy?: boolean;
  /** Apply chosen values, or `null` to go back to the defaults. */
  onApply: (values: ParameterValues | null) => void;
}

/** One bar above the visuals: an input per parameter, Apply re-runs everything with the chosen values. */
export function ParameterBar({ parameters, applied, disabled, busy, onApply }: ParameterBarProps) {
  const baseId = useId();
  const t = useT(parameterBarMessages);
  const current = (source: ParameterValues | null) => Object.fromEntries(parameters.map(parameter => [keyOf(parameter.name), source?.[keyOf(parameter.name)] ?? parameter.defaultValue]));
  const [draft, setDraft] = useState<ParameterValues>(() => current(applied));
  const signature = parameters.map(parameter => `${parameter.name}=${parameter.defaultValue}`).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setDraft(current(applied)); }, [signature, applied]);
  if (!parameters.length) return null;
  const inUse = current(applied);
  const changed = parameters.some(parameter => draft[keyOf(parameter.name)] !== inUse[keyOf(parameter.name)]);
  const atDefaults = parameters.every(parameter => inUse[keyOf(parameter.name)] === parameter.defaultValue);
  const problem = parameters.map(parameter => parameterProblem(parameter, draft[keyOf(parameter.name)] ?? '', t.locale)).find(Boolean) ?? null;
  return <form className="drp-parameter-bar" role="group" aria-label={t('groupLabel')} onSubmit={event => { event.preventDefault(); if (!problem && changed) onApply(draft); }}>
    <span className="drp-parameter-bar-title">{t('title')}</span>
    {parameters.map(parameter => {
      const id = `${baseId}-${parameter.name.slice(1)}`;
      return <div key={parameter.name} className="drp-parameter-bar-field">
        <label className="drp-label" htmlFor={id}>{parameter.label}</label>
        {parameter.dataType === 'date'
          ? <DateField id={id} size="sm" disabled={disabled} value={draft[keyOf(parameter.name)] ?? ''}
            onChange={value => setDraft(values => ({ ...values, [keyOf(parameter.name)]: value }))} />
          : <input id={id} className="drp-input" disabled={disabled} type="text"
            inputMode={parameter.dataType === 'integer' || parameter.dataType === 'decimal' ? 'decimal' : undefined}
            maxLength={4000}
            value={draft[keyOf(parameter.name)] ?? ''}
            onChange={event => setDraft(values => ({ ...values, [keyOf(parameter.name)]: event.target.value }))} />}
      </div>;
    })}
    <div className="drp-parameter-bar-actions">
      <button type="button" className="drp-button drp-button-small" disabled={disabled || busy || atDefaults && !changed} onClick={() => { setDraft(current(null)); onApply(null); }}>{t('reset')}</button>
      <button type="submit" className="drp-button drp-button-primary drp-button-small" disabled={disabled || busy || !changed || !!problem}>{busy ? t('refreshing') : t('apply')}</button>
    </div>
    {problem && changed && <p className="drp-parameter-bar-error" role="alert">{problem}</p>}
  </form>;
}
