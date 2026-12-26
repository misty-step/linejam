// The one HTTP client behind the CLI and the MCP server. It calls the same
// versioned Worker routes (`/api/v1/*`) as every other client, with the same
// guest credential, and nothing else: no admin key, no direct storage access,
// no rule of its own.

export class Rejection extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface MintedGuest {
  guestId: string;
  guestToken: string;
}

export type ShareKind = 'poem' | 'recap';

export function baseUrl(): string {
  const url = process.env.LINEJAM_URL;
  if (!url) throw new Rejection(0, 'no_target', 'Set LINEJAM_URL to the Linejam Worker, e.g. http://127.0.0.1:8787');
  return url.replace(/\/+$/, '');
}

export class Linejam {
  private readonly url: string;
  private readonly token: string | null;

  constructor(url: string, token: string | null = null) {
    this.url = url;
    this.token = token;
  }

  as(token: string): Linejam {
    return new Linejam(this.url, token);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    const hasBody = method !== 'GET' && method !== 'HEAD' && method !== 'DELETE';
    if (hasBody) headers['content-type'] = 'application/json';
    let response: Response;
    try {
      response = await fetch(this.url + path, {
        method,
        headers,
        body: hasBody ? JSON.stringify(body ?? {}) : undefined,
      });
    } catch (error) {
      throw new Rejection(0, 'unreachable', `Cannot reach ${this.url}: ${(error as Error).message}`);
    }
    if (response.status === 204) return null as T;
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      throw new Rejection(response.status, 'bad_response', 'The server did not answer with JSON');
    }
    if (!response.ok) {
      const error = (parsed as { error?: { code?: string; message?: string } } | null)?.error;
      throw new Rejection(response.status, error?.code ?? 'error', error?.message ?? `HTTP ${response.status}`);
    }
    return parsed as T;
  }

  health() {
    return this.request('GET', '/api/v1/health');
  }
  rules() {
    return this.request('GET', '/api/v1/rules');
  }
  async mintGuest(): Promise<MintedGuest> {
    const minted = await new Linejam(this.url).request<{ guestId: string; token: string }>('POST', '/api/v1/guest', {
      fresh: true,
    });
    return { guestId: minted.guestId, guestToken: minted.token };
  }
  guestStatus() {
    return this.request('GET', '/api/v1/guest');
  }
  account(detail = false) {
    return this.request('GET', detail ? '/api/v1/account?detail=1' : '/api/v1/account');
  }
  getPreferences() {
    return this.request('GET', '/api/v1/preferences');
  }
  setPreferences(patch: Record<string, unknown>) {
    return this.request('PUT', '/api/v1/preferences', patch);
  }
  createRoom(penName: string, emblem: string) {
    return this.request('POST', '/api/v1/rooms', { penName, emblem });
  }
  joinRoom(code: string, penName: string, emblem: string) {
    return this.request('POST', `/api/v1/rooms/${encodeURIComponent(code)}/join`, { penName, emblem });
  }
  roomState(code: string, since?: number) {
    const query = since !== undefined ? `?v=${encodeURIComponent(String(since))}` : '';
    return this.request('GET', `/api/v1/rooms/${encodeURIComponent(code)}${query}`);
  }
  startGame(code: string) {
    return this.request('POST', `/api/v1/rooms/${encodeURIComponent(code)}/start`);
  }
  assignment(code: string) {
    return this.request('GET', `/api/v1/rooms/${encodeURIComponent(code)}/assignment`);
  }
  submitLine(code: string, poemId: string, lineIndex: number, text: string) {
    return this.request('POST', `/api/v1/rooms/${encodeURIComponent(code)}/lines`, { poemId, lineIndex, text });
  }
  revealPoem(code: string, poemId: string) {
    return this.request('POST', `/api/v1/rooms/${encodeURIComponent(code)}/reveal`, { poemId });
  }
  finishReading(code: string, poemId: string) {
    return this.request('POST', `/api/v1/rooms/${encodeURIComponent(code)}/finish-reading`, { poemId });
  }
  endGame(code: string) {
    return this.request('POST', `/api/v1/rooms/${encodeURIComponent(code)}/end`);
  }
  toLobby(code: string) {
    return this.request('POST', `/api/v1/rooms/${encodeURIComponent(code)}/lobby`);
  }
  closeRoom(code: string) {
    return this.request('POST', `/api/v1/rooms/${encodeURIComponent(code)}/close`);
  }
  leaveRoom(code: string) {
    return this.request('POST', `/api/v1/rooms/${encodeURIComponent(code)}/leave`);
  }
  listPoems() {
    return this.request('GET', '/api/v1/poems');
  }
  getPoem(poemId: string, share?: string) {
    const query = share ? `?share=${encodeURIComponent(share)}` : '';
    return this.request('GET', `/api/v1/poems/${encodeURIComponent(poemId)}${query}`);
  }
  listRecaps() {
    return this.request('GET', '/api/v1/recaps');
  }
  getRecap(gameId: string, share?: string) {
    const query = share ? `?share=${encodeURIComponent(share)}` : '';
    return this.request('GET', `/api/v1/recaps/${encodeURIComponent(gameId)}${query}`);
  }
  toggleFavorite(poemId: string, options?: { on?: boolean; share?: string }) {
    const body: Record<string, unknown> = {};
    if (options?.on !== undefined) body.on = options.on;
    if (options?.share !== undefined) body.share = options.share;
    return this.request('POST', `/api/v1/poems/${encodeURIComponent(poemId)}/favorite`, body);
  }
  listFavorites() {
    return this.request('GET', '/api/v1/favorites');
  }
  private shareBase(kind: ShareKind, id: string): string {
    return `/api/v1/${kind === 'poem' ? 'poems' : 'recaps'}/${encodeURIComponent(id)}/share`;
  }
  beginShare(kind: ShareKind, id: string) {
    return this.request('POST', this.shareBase(kind, id));
  }
  confirmShare(kind: ShareKind, id: string, token: string) {
    return this.request('POST', `${this.shareBase(kind, id)}/confirm`, { token });
  }
  cancelShare(kind: ShareKind, id: string, token: string) {
    return this.request('POST', `${this.shareBase(kind, id)}/cancel`, { token });
  }
  revokeShare(kind: ShareKind, id: string) {
    return this.request('DELETE', this.shareBase(kind, id));
  }
}
