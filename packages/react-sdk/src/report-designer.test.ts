import { describe, expect, it } from 'vitest';
import type { DatasetDefinition } from '@drp/contracts';
import { describeFilter, draftToFilter, fieldTypeLabel, filterToDraft, operatorLabel, operatorsFor, type FilterDraft, type FilterOp } from './report-designer';

const dataset: DatasetDefinition = {
  schemaVersion: 1, id: 'sales.orders', version: 1, name: 'Sales orders', description: '', grain: 'One row per order',
  fields: [
    { id: 'region', label: 'Region', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
    { id: 'orderDate', label: 'Order date', dataType: 'date', role: 'dimension', allowedAggregations: [], filterable: true, sortable: true },
    { id: 'quantity', label: 'Quantity', dataType: 'integer', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
    { id: 'revenue', label: 'Revenue', dataType: 'decimal', role: 'measure', allowedAggregations: ['sum'], filterable: true, sortable: true },
    { id: 'secret', label: 'Internal code', dataType: 'string', role: 'dimension', allowedAggregations: [], filterable: false, sortable: false },
  ],
};
const draft = (field: string, op: FilterOp, value: string): FilterDraft => ({ id: 'f', field, op, value });

describe('draftToFilter', () => {
  it('converts typed values into query.v1 filters', () => {
    expect(draftToFilter(draft('region', 'eq', ' North '), dataset).filter).toEqual({ field: 'region', op: 'eq', value: 'North' });
    expect(draftToFilter(draft('quantity', 'gte', '12'), dataset).filter).toEqual({ field: 'quantity', op: 'gte', value: 12 });
    expect(draftToFilter(draft('revenue', 'lt', '1250.50'), dataset).filter).toEqual({ field: 'revenue', op: 'lt', value: 1250.5 });
    expect(draftToFilter(draft('orderDate', 'lte', '2026-02-28'), dataset).filter).toEqual({ field: 'orderDate', op: 'lte', value: '2026-02-28' });
    expect(draftToFilter(draft('region', 'in', 'North, South,,'), dataset).filter).toEqual({ field: 'region', op: 'in', value: ['North', 'South'] });
    expect(draftToFilter(draft('revenue', 'isNull', 'ignored'), dataset).filter).toEqual({ field: 'revenue', op: 'isNull' });
  });

  it('keeps incomplete or invalid filters out of the query with a reason', () => {
    expect(draftToFilter(draft('region', 'eq', '   '), dataset)).toEqual({ error: 'Enter a value.' });
    expect(draftToFilter(draft('quantity', 'eq', '1.5'), dataset).error).toBe('Enter a whole number.');
    expect(draftToFilter(draft('quantity', 'eq', '9007199254740993'), dataset).error).toBe('Enter a whole number.');
    expect(draftToFilter(draft('revenue', 'eq', '1e5'), dataset).error).toBe('Enter a number, such as 1250.50.');
    expect(draftToFilter(draft('orderDate', 'eq', '2026-02-30'), dataset).error).toBe('Enter a valid date.');
    expect(draftToFilter(draft('region', 'in', ' , '), dataset).error).toBe('Enter one or more values, separated by commas.');
    expect(draftToFilter(draft('region', 'in', Array.from({ length: 101 }, (_, index) => `v${index}`).join(',')), dataset).error).toBe('Use at most 100 values.');
    expect(draftToFilter(draft('region', 'eq', 'x'.repeat(257)), dataset).error).toBe('Use at most 256 characters.');
    expect(draftToFilter(draft('region', 'gt', 'North'), dataset).error).toBe('Choose a condition.');
    expect(draftToFilter(draft('secret', 'eq', 'A'), dataset).error).toBe('Choose a field to filter.');
    expect(draftToFilter(draft('missing', 'eq', 'A'), dataset).error).toBe('Choose a field to filter.');
    expect(draftToFilter(draft('region', 'eq', 'North'), undefined).error).toBe('Choose a field to filter.');
  });

  it('round-trips saved filters through the editor', () => {
    for (const filter of [
      { field: 'region', op: 'in' as const, value: ['North', 'South'] },
      { field: 'revenue', op: 'gte' as const, value: 1250.5 },
      { field: 'orderDate', op: 'eq' as const, value: '2026-01-31' },
      { field: 'region', op: 'isNull' as const },
    ]) {
      expect(draftToFilter(filterToDraft(filter), dataset).filter).toEqual(filter);
    }
  });

  it('describes filters in plain language without SQL', () => {
    expect(describeFilter({ field: 'orderDate', op: 'gte', value: '2026-01-01' }, dataset)).toBe('Order date is on or after 2026-01-01');
    expect(describeFilter({ field: 'region', op: 'in', value: ['North', 'South'] }, dataset)).toBe('Region is any of North, South');
    expect(describeFilter({ field: 'revenue', op: 'isNull' }, dataset)).toBe('Revenue is empty');
    expect(operatorsFor('date')).not.toContain('in');
  });
});

describe('designer text outside React', () => {
  it('defaults to English and translates on request (ADR-033)', () => {
    expect(fieldTypeLabel('integer')).toBe('Whole number');
    expect(fieldTypeLabel('integer', 'vi')).toBe('Số nguyên');
    expect(operatorLabel('gte', 'date')).toBe('is on or after');
    expect(operatorLabel('gte', 'date', 'vi')).toBe('từ ngày');
    expect(operatorLabel('lte', 'decimal', 'vi')).toBe('tối đa');
    expect(operatorLabel('isNull', 'string', 'vi')).toBe('để trống');
  });

  it('explains an incomplete filter in the caller’s language, keeping the field label as written', () => {
    expect(draftToFilter(draft('region', 'eq', '   '), dataset, 'vi').error).toBe('Hãy nhập một giá trị.');
    expect(draftToFilter(draft('quantity', 'eq', '1.5'), dataset, 'vi').error).toBe('Hãy nhập số nguyên.');
    expect(draftToFilter(draft('secret', 'eq', 'A'), dataset, 'vi').error).toBe('Hãy chọn trường để lọc.');
    expect(draftToFilter(draft('region', 'in', 'North, ,'), dataset, 'vi').filter).toEqual({ field: 'region', op: 'in', value: ['North'] });
    expect(draftToFilter(draft('quantity', 'in', '1,x'), dataset, 'vi').error).toBe('“x”: Hãy nhập số nguyên.');
    expect(describeFilter({ field: 'orderDate', op: 'gte', value: '2026-01-01' }, dataset, 'vi')).toBe('Order date từ ngày 2026-01-01');
    expect(describeFilter({ field: 'revenue', op: 'isNull' }, dataset, 'vi')).toBe('Revenue để trống');
  });
});
