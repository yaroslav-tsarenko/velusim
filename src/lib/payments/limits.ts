/** Payment limits in EUR. Shared by the UI and the server actions. */

/** Wallet top-ups (always paid by card). */
export const TOP_UP_MIN_EUR = 10;
export const TOP_UP_MAX_EUR = 1000;

/** Smallest eSIM purchase that can be paid by card. Cheaper plans are paid from the wallet balance. */
export const CARD_PAYMENT_MIN_EUR = 10;
