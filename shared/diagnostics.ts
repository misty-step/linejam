// Error text, function names and URL segments can contain arbitrary contributions.
// Keep categories and source locations. Apply the same rules before the beacon
// leaves the browser and again at the Worker for older clients.
const TYPES = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'URIError',
  'EvalError',
  'AggregateError',
  'DOMException',
  'AbortError',
  'NotAllowedError',
  'NetworkError',
  'SecurityError',
  'QuotaExceededError',
  'TimeoutError',
  'SecurityPolicyViolation',
  'ApiError',
  'string',
  'number',
  'object',
  'undefined',
  'boolean',
]);

export function diagnosticType(type: string): string {
  return TYPES.has(type) ? type : 'Error';
}

export function diagnosticRoute(path: string): string {
  const clean = path.split(/[?#]/, 1)[0]!;
  if (/^(?:alarm:(?:room|archive)|\/(?:join|poems|account|privacy|terms)?)$/.test(clean)) return clean;
  const page = /^\/(room|poem|recap|poems)\//.exec(clean);
  if (page) return `/${page[1]}/:id`;
  const api =
    /^(\/api\/(?:v1\/)?(rooms|poems|recaps|guest|account|auth|preferences|favorites|rules|health|telemetry))(?:\/([^/]+)(.*))?$/.exec(
      clean
    );
  if (!api) return '/other';
  const [, base, collection, id, action] = api;
  if (!id || !['rooms', 'poems', 'recaps'].includes(collection!)) return base!;
  const suffix =
    /^\/(?:join|start|leave|close|end|lines|reveal|finish-reading|takeover|lobby|ws|favorite|share(?:\/(?:confirm|cancel))?)$/.test(
      action!
    )
      ? action
      : '';
  return `${base}/:id${suffix}`;
}

// Only script positions from known bundles, never the first line (the
// exception message), dynamic function names, hostnames or page URLs.
export function diagnosticFrames(stack: string) {
  const locations = [];
  for (const line of stack.slice(0, 4000).split('\n').slice(0, 40)) {
    const position =
      /^\s*at .*?\b(app|theme|worker|index|account-client)(?:\.[a-f0-9]{20}|-[A-Z0-9]{8})?\.js:(\d{1,8}):(\d{1,8})\)?$/.exec(
        line
      );
    if (position)
      locations.push({ filename: position[1] + '.js', lineno: Number(position[2]), colno: Number(position[3]) });
  }
  return locations;
}

export function cspDirective(value: string): string {
  return /^(?:(?:default|connect|style|script|img|media|font|object|worker|frame|manifest|child)-src(?:-elem|-attr)?|form-action|base-uri|frame-ancestors)$/.test(
    value
  )
    ? value
    : 'other';
}

export function blockedOrigin(uri: string): string {
  if (['inline', 'eval', 'wasm-eval', 'data', 'blob'].includes(uri)) return uri;
  try {
    const url = new URL(uri);
    if (/^https?:$/.test(url.protocol) && url.origin.length <= 120) return url.origin;
  } catch {
    // A non-URL can be arbitrary text.
  }
  return 'other';
}
