/// <reference types="@cloudflare/workers-types" />

declare namespace Cloudflare {
  interface Env {
    DB: D1Database; BUCKET: R2Bucket; ASSETS: Fetcher;
    LANTERN_SITES_LEGACY_READONLY_ENABLED?: string;
    LANTERN_SITES_LEGACY_ORIGIN?: string;
    LANTERN_WEB_PRACTICE_ORIGIN?: string;
    LANTERN_WEB_PRACTICE_UPLOAD_ENABLED?: string;
    LANTERN_WEB_WORD_RATINGS_ENABLED?: string;
    LANTERN_WEB_PRACTICE_GROUPS_ENABLED?: string;
    LANTERN_WEB_PRACTICE_ACCOUNT?: Fetcher;
  }
}
