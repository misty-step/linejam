import type { Emblem } from '../../shared/rules.ts';
import type { ArchiveEntry, CircleView, PoemView, RecapView, RoomView } from '../../shared/types.ts';
import type { Link } from './net.ts';

export type Route =
  | { name: 'landing'; code: string }
  | { name: 'room'; code: string }
  | { name: 'poems' }
  | { name: 'poem'; id: string; share: string | null }
  | { name: 'recap'; id: string; share: string | null }
  | { name: 'account' }
  | { name: 'notfound' };

export type Theme = 'system' | 'light' | 'dark';
type ReadingPage =
  | { status: 'loading' | 'missing' | 'error' }
  | { status: 'poem'; view: PoemView }
  | { status: 'recap'; view: RecapView };

export function shownPoem(circle: CircleView, replay: string | null) {
  return (
    circle.poems.find((p) => p.id === replay && p.lines) ?? circle.poems.find((p) => p.state === 'reading') ?? null
  );
}

export interface State {
  route: Route;
  guest: { status: 'checking' | 'ready' | 'none' | 'invalid' | 'offline'; guestId: string | null };
  theme: Theme;
  muted: boolean;
  playing: { id: string; line: number } | null;
  menuOpen: boolean;

  penName: string;
  emblem: Emblem;
  entryBusy: 'create' | 'join' | null;
  errors: { penName?: string; code?: string };

  room: RoomView | null;
  roomError: string | null;
  roomGone: 'closed' | null;
  link: Link;
  draft: string;
  tally: number;
  lineError: string | null;
  replay: string | null;
  /** Share status per poem id, or `recap:<gameId>`. Undefined until loaded. */
  shares: Record<string, { active: boolean; path: string | null } | undefined>;

  archive: { status: 'loading' | 'ready' | 'error'; entries: ArchiveEntry[] };
  page: ReadingPage;

  busy: Record<string, boolean>;
  flash: Record<string, { text: string; kind: 'ok' | 'error' } | undefined>;
  nudge: string | null;
}

/** [L1-3.10] Submit state belongs to one assignment, so a settling line never blocks the next round's. */
export function lineBusyKey(gameId: string, lineIndex: number): string {
  return `line:${gameId}:${lineIndex}`;
}
