import type { QueryFilter, Scalar, TimeGrain } from '@drp/contracts';

// Time grains (ADR-019). A grouped date value is the first day of its period.

export const TIME_GRAINS: readonly TimeGrain[] = ['year', 'quarter', 'month', 'week', 'day'];
export const GRAIN_LABELS: Record<TimeGrain, string> = { year: 'Year', quarter: 'Quarter', month: 'Month', week: 'Week', day: 'Day' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A readable label for the first day of a period, such as "Q2 2026" or "Apr 2026". */
export function formatPeriod(value: Scalar | undefined, grain: TimeGrain): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return value === null || value === undefined ? '—' : String(value);
  const [year, month] = [Number(value.slice(0, 4)), Number(value.slice(5, 7))];
  switch (grain) {
    case 'year': return String(year);
    case 'quarter': return `Q${Math.floor((month - 1) / 3) + 1} ${year}`;
    case 'month': return `${MONTHS[month - 1]} ${year}`;
    case 'week': return `Week of ${value.slice(0, 10)}`;
    default: return value.slice(0, 10);
  }
}

/** True when a date is the first day of its period, i.e. a value grouped by this grain. */
export function isPeriodStart(value: Scalar | undefined, grain: TimeGrain): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return false;
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  switch (grain) {
    case 'year': return month === 1 && day === 1;
    case 'quarter': return day === 1 && (month - 1) % 3 === 0;
    case 'month': return day === 1;
    case 'week': return new Date(`${value.slice(0, 10)}T00:00:00Z`).getUTCDay() === 1;
    default: return true;
  }
}

export function addPeriod(start: string, grain: TimeGrain): string {
  const date = new Date(`${start.slice(0, 10)}T00:00:00Z`);
  if (grain === 'year') date.setUTCFullYear(date.getUTCFullYear() + 1);
  else if (grain === 'quarter') date.setUTCMonth(date.getUTCMonth() + 3);
  else if (grain === 'month') date.setUTCMonth(date.getUTCMonth() + 1);
  else date.setUTCDate(date.getUTCDate() + (grain === 'week' ? 7 : 1));
  return date.toISOString().slice(0, 10);
}

/** Filters that select one value of a field, or one period of a date grouped by a grain. */
export function filtersForValue(field: string, value: Scalar, grain?: TimeGrain): QueryFilter[] {
  if (grain && typeof value === 'string') return [{ field, op: 'gte', value: value.slice(0, 10) }, { field, op: 'lt', value: addPeriod(value, grain) }];
  return [{ field, op: 'eq', value }];
}
