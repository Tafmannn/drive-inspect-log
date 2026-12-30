// Shared result vocabulary for the release-validation framework.
//
// Every check returns one of these statuses. The runner aggregates them into a
// suite status and an overall status, and decides the process exit code.
//
// Truth Mode contract:
//   - PASS         : the check was actually executed and met its criteria.
//   - WARNING      : executed; non-blocking concern a human should review.
//   - FAIL         : executed; criteria not met.
//   - NOT_EXECUTED : could not run here (no live env / missing credentials).
//                    NEVER reported as PASS. Does not, by itself, fail the run.
//   - SKIPPED      : intentionally filtered out via --only / --skip.
export const STATUS = Object.freeze({
  PASS: "PASS",
  WARNING: "WARNING",
  FAIL: "FAIL",
  NOT_EXECUTED: "NOT_EXECUTED",
  SKIPPED: "SKIPPED",
});

// Ordering used to roll many check statuses up into one. Higher index = more
// severe / more authoritative for the rolled-up value.
const SEVERITY = [
  STATUS.SKIPPED,
  STATUS.NOT_EXECUTED,
  STATUS.PASS,
  STATUS.WARNING,
  STATUS.FAIL,
];

export function rollup(statuses) {
  if (!statuses.length) return STATUS.NOT_EXECUTED;
  // A partial run needs review even when every executed check passed.
  if (statuses.includes(STATUS.PASS) && statuses.includes(STATUS.NOT_EXECUTED)
      && !statuses.includes(STATUS.FAIL)) return STATUS.WARNING;
  return statuses.reduce(
    (worst, s) => (SEVERITY.indexOf(s) > SEVERITY.indexOf(worst) ? s : worst),
    STATUS.SKIPPED,
  );
}

// Filtered suites are outside the requested scope. Non-critical failures
// remain visible as warnings without changing the critical-only exit policy.
export function overallStatus(suites) {
  return rollup(suites.map(({ status, critical }) =>
    status === STATUS.FAIL && !critical ? STATUS.WARNING : status
  ));
}

export function check(name, status, detail = "") {
  return { name, status, detail: String(detail) };
}

export const pass = (name, detail) => check(name, STATUS.PASS, detail);
export const warn = (name, detail) => check(name, STATUS.WARNING, detail);
export const fail = (name, detail) => check(name, STATUS.FAIL, detail);
export const notExecuted = (name, detail) =>
  check(name, STATUS.NOT_EXECUTED, detail);

export const ICON = Object.freeze({
  PASS: "✅",
  WARNING: "⚠️",
  FAIL: "❌",
  NOT_EXECUTED: "⏭️",
  SKIPPED: "⚪",
});
