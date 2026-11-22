/**
 * Website analytics is intentionally disabled.
 *
 * The marketing site and authenticated platform share a client-side router.
 * A third-party script injected on the public route could continue observing
 * navigation after the user enters /platform. Route exclusion must be verified
 * against a real vendor implementation before any tracking is enabled.
 *
 * No network calls, cookies, identifiers, or browser storage are used here.
 */
export const registerWebsiteAnalytics = (): void => {
  // Deliberately inert until privacy, consent, and route-isolation review.
};
