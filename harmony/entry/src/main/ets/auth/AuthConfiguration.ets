// Dedicated build-owned endpoint. Empty keeps network accounts CLOSED.
// Enabling requires a reviewed HTTPS product service, never a JS/runtime flag.
export const AUTH_API_ORIGIN: string = 'https://lantern-auth-test-20261031.zhuangzeliang.chatgpt.site';

// Build-owned Asset namespace; the checked-in default preserves existing builds.
export const AUTH_SESSION_ALIAS: string = 'lantern-product-auth-session-v1';

// Paired ordinary practice and check-in trial. Only the staging generator enables it.
export const AUTH_PRACTICE_SYNC_TRIAL: boolean = false;
export const AUTH_WORD_RATING_TRIAL: boolean = false;

// Enable the group handoff proxy only in an explicitly paired staging build.
export const AUTH_PRACTICE_GROUP_TRIAL: boolean = false;
