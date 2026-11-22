import type { Organization } from './types.ts';
import { isISOCountryCode, isIanaTimeZone, LEGACY_COUNTRY_TIMEZONES } from '../../src/shared/regions.ts';

type ValidationError = 'INVALID_ORGANIZATION_SETTINGS' | 'INVALID_COUNTRY_CODE'
  | 'INVALID_TIMEZONE' | 'TIMEZONE_REQUIRED' | 'INVALID_LOCALE';

type Result = { valid: true; countryCode?: string; timezone?: string }
  | { valid: false; error: ValidationError };

/**
 * Validate every location update before a tenant record is mutated.
 * A country does not imply a timezone globally; only legacy single-zone
 * country changes can supply a compatibility default.
 */
export function validateOrganizationSettingsLocation(
  payload: unknown,
  existing: Pick<Organization, 'countryCode' | 'timezone'>,
): Result {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return { valid: false, error: 'INVALID_ORGANIZATION_SETTINGS' };
  }
  const data = payload as Record<string, unknown>;
  const hasCountry = Object.hasOwn(data, 'countryCode');
  const hasTimezone = Object.hasOwn(data, 'timezone');
  let countryCode: string | undefined;
  let timezone: string | undefined;

  if (hasCountry) {
    if (typeof data.countryCode !== 'string') {
      return { valid: false, error: 'INVALID_COUNTRY_CODE' };
    }
    countryCode = data.countryCode.trim().toUpperCase();
    if (!isISOCountryCode(countryCode)) {
      return { valid: false, error: 'INVALID_COUNTRY_CODE' };
    }
  }

  if (hasTimezone) {
    if (typeof data.timezone !== 'string') {
      return { valid: false, error: 'INVALID_TIMEZONE' };
    }
    timezone = data.timezone.trim();
    if (!isIanaTimeZone(timezone)) {
      return { valid: false, error: 'INVALID_TIMEZONE' };
    }
  }

  if (Object.hasOwn(data, 'locale') && data.locale !== 'ar' && data.locale !== 'en') {
    return { valid: false, error: 'INVALID_LOCALE' };
  }

  if (countryCode && countryCode !== existing.countryCode && !hasTimezone) {
    timezone = LEGACY_COUNTRY_TIMEZONES[countryCode];
    if (!timezone) return { valid: false, error: 'TIMEZONE_REQUIRED' };
  }

  return { valid: true, countryCode, timezone };
}
