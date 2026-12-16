// A device that stays active renews once a month. An abandoned one expires.
export const SESSION_TTL_SECONDS = 365 * 86400;
export const SESSION_RENEW_AFTER_SECONDS = 30 * 86400;
export const RENEW_BELOW_SECONDS = SESSION_TTL_SECONDS - SESSION_RENEW_AFTER_SECONDS;
