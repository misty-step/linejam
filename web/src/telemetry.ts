// [L1-8.3] Uncaught errors, unhandled rejections and CSP violations become one
// diagnostic beacon each to the same origin. No SDK, no other origin, no
// credential: the Worker validates, scrubs and forwards ([L1-8.4], [L1-8.6]).

import {
  blockedOrigin,
  cspDirective,
  diagnosticRoute,
  diagnosticFrames,
  diagnosticType,
} from '../../shared/diagnostics.ts';

const ENDPOINT = '/api/telemetry/error';
const MAX_PER_PAGE = 10;
const sent = new Set<string>();

function beacon(payload: Record<string, string | undefined>): void {
  const key = `${payload.kind}|${payload.type}|${payload.message}|${payload.stack}`;
  if (sent.has(key) || sent.size >= MAX_PER_PAGE) return;
  sent.add(key);
  // A beacon that cannot be delivered is dropped: reporting an error must never
  // raise another one, and the Worker logs every beacon it does receive.
  fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'omit',
    keepalive: true,
    body: JSON.stringify({ ...payload, route: diagnosticRoute(location.pathname) }),
  }).catch(() => undefined);
}

function capture(kind: 'browser_error' | 'unhandled_rejection', value: unknown): void {
  const error = value instanceof Error ? value : null;
  const type = diagnosticType(error ? error.name : typeof value);
  const stack =
    typeof error?.stack === 'string'
      ? diagnosticFrames(error.stack)
          .map((f) => `    at ${f.filename}:${f.lineno}:${f.colno}`)
          .join('\n')
      : '';
  beacon({ kind, type, message: kind === 'browser_error' ? 'Uncaught error' : 'Unhandled rejection', stack });
}

window.addEventListener('error', (event) => capture('browser_error', event.error));
window.addEventListener('unhandledrejection', (event) => capture('unhandled_rejection', event.reason));

document.addEventListener('securitypolicyviolation', (event) => {
  const blocked = blockedOrigin(event.blockedURI);
  const directive = cspDirective(event.effectiveDirective);
  beacon({
    kind: 'csp_violation',
    type: 'SecurityPolicyViolation',
    message: `${directive} blocked ${blocked}`,
    directive,
    blocked,
  });
});
