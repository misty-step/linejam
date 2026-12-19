import type { ArchiveDO } from './archive.ts';
import type { RoomDO } from './room.ts';

export interface Env {
  ASSETS: Fetcher;
  ROOM: DurableObjectNamespace<RoomDO>;
  ARCHIVE: DurableObjectNamespace<ArchiveDO>;
  LEGACY_VAULT: DurableObjectNamespace;
  /** Optional player account store (Better Auth + saved profiles). Kept off live room hot-paths. */
  DB?: D1Database;
  /** Signs optional Better Auth session cookies. Unset = accounts off; guest rooms untouched. */
  BETTER_AUTH_SECRET?: string;
  /** Cloudflare Email Sending binding for one-tap magic sign-in links. */
  EMAIL?: SendEmail;
  EMAIL_FROM?: string;
  /** Public origin when served behind a reverse proxy (local preview). */
  ORIGIN?: string;
  GUEST_TOKEN_SECRET?: string;
  LINEJAM_ADMIN_KEY?: string;
  LINEJAM_ENVIRONMENT?: string;
  RETENTION_GC_ENABLED?: string;
  /** Sentry DSN secret. Unbound = error forwarding is a no-op ([L1-8.7]). */
  SENTRY_DSN?: string;
  /** Accepted as a second name for the same DSN ([L1-8.4]). */
  NEXT_PUBLIC_SENTRY_DSN?: string;
}
