import { AUTH_PRACTICE_SYNC_TRIAL, AUTH_WORD_RATING_TRIAL, AUTH_PRACTICE_GROUP_TRIAL } from '../auth/AuthConfiguration';

// Broad study sync remains closed in all build configurations.
export const NATIVE_CLOUD_SYNC_ENABLED: boolean = false;
// The practice protocol also carries check-ins; the older check-in-only bridge stays separate.
export const NATIVE_CHECKIN_SYNC_ENABLED: boolean = false;
export const NATIVE_PRACTICE_SYNC_ENABLED: boolean = AUTH_PRACTICE_SYNC_TRIAL;
export const NATIVE_WORD_RATING_ENABLED: boolean = AUTH_PRACTICE_SYNC_TRIAL && AUTH_WORD_RATING_TRIAL;
export const NATIVE_PRACTICE_GROUP_ENABLED: boolean = AUTH_PRACTICE_SYNC_TRIAL && AUTH_PRACTICE_GROUP_TRIAL;
