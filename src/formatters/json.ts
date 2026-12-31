import type { ValidationReport } from '../runner.ts';
import type { Formatter } from './types.ts';

/** Structured JSON formatter — serializes the full {@link ValidationReport}. */
export const jsonFormatter: Formatter = {
  format(report: ValidationReport): string {
    return JSON.stringify(report, null, 2) + '\n';
  },
};

/**
 * Serialize a list of reports as one JSON array — the document a range
 * validation prints.
 */
export function formatJsonReports(reports: readonly ValidationReport[]): string {
  return JSON.stringify(reports, null, 2) + '\n';
}
