import { caseRight, type CaptureCaseReport } from './capture.ts';

/**
 * A bench report as calendar-models publishes it (`train/round.sh
 * publish`). A blind case keeps whether it passed and nothing else: not
 * its id, its words, its prompt or the model's answer, as every table the
 * bench prints counts it and never names it, and as calendar-models'
 * README says of its reports. Every report kind is told by the shape of its cases: the
 * phrase bench's `ok`, find a time's `arms`, capture's `events`, Ask's
 * `failed`.
 */

type Case = Readonly<Record<string, unknown>>;

const failedNone = (value: unknown): boolean => Array.isArray(value) && value.length === 0;

/** What a blind case keeps: whether it passed, as its kind says it. */
const verdict = (each: Case): Case => {
  if (typeof each['ok'] === 'boolean') {
    return { ok: each['ok'] };
  }
  const arms = each['arms'];
  if (typeof arms === 'object' && arms !== null) {
    return {
      arms: Object.fromEntries(
        Object.entries(arms).map(([arm, result]) => [
          arm,
          { ok: failedNone((result as Case | null)?.['failed']) },
        ]),
      ),
    };
  }
  if (Array.isArray(each['events'])) {
    return { ok: caseRight(each as unknown as CaptureCaseReport) };
  }
  if (Array.isArray(each['failed'])) {
    return { ok: failedNone(each['failed']) };
  }
  return {};
};

/** The report with every blind case cut to its verdict; any other JSON as it is. */
export const publishedReport = (report: unknown): unknown => {
  if (typeof report !== 'object' || report === null || !('cases' in report)) {
    return report;
  }
  const { cases } = report;
  if (!Array.isArray(cases)) {
    return report;
  }
  return {
    ...report,
    cases: cases.map((each: unknown) =>
      typeof each === 'object' && each !== null && (each as Case)['blind'] === true
        ? { blind: true, ...verdict(each as Case) }
        : each,
    ),
  };
};
