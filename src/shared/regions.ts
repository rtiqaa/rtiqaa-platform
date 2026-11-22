/**
 * ISO 3166-1 alpha-2 country codes (249 entries), shared by client and API.
 * Display names are localized by Intl.DisplayNames; country choice does not
 * imply a timezone because many countries span multiple IANA zones.
 */
export const ISO_COUNTRY_CODES: string[] = `
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ
BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ
DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY
HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT
JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ
LA LB LC LI LK LR LS LT LU LV LY
MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ
NA NC NE NF NG NI NL NO NP NR NU NZ
OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY
QA RE RO RS RU RW
SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ
TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ
UA UG UM US UY UZ VA VC VE VG VI VN VU
WF WS YE YT ZA ZM ZW
`.trim().split(/\s+/);

const ISO_COUNTRY_SET = new Set(ISO_COUNTRY_CODES);

export const LEGACY_COUNTRY_TIMEZONES: Readonly<Record<string, string>> = Object.freeze({
  YE: 'Asia/Aden', SA: 'Asia/Riyadh', AE: 'Asia/Dubai',
  EG: 'Africa/Cairo', KW: 'Asia/Kuwait', QA: 'Asia/Qatar',
  // Older institution settings also allowed these three jurisdictions.
  OM: 'Asia/Muscat', BH: 'Asia/Bahrain', JO: 'Asia/Amman',
});

export const isISOCountryCode = (code: string): boolean =>
  /^[A-Z]{2}$/.test(code) && ISO_COUNTRY_SET.has(code);

export const isIanaTimeZone = (zone: string): boolean => {
  if (!zone || zone.length > 80 || !/^[A-Za-z0-9_+\/-]+$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(0);
    return true;
  } catch {
    return false;
  }
};

type CountryOption = { code: string; label: string };
const countryOptionsCache = new Map<'ar' | 'en', CountryOption[]>();

// Stable option objects avoid recomputing 249 localized labels on each form keystroke.
export const getCountryOptions = (locale: 'ar' | 'en' = 'ar'): CountryOption[] => {
  const cached = countryOptionsCache.get(locale);
  if (cached) return cached;

  const names = typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames([locale], { type: 'region' }) : undefined;
  const options = ISO_COUNTRY_CODES.map((code) => ({ code, label: names?.of(code) || code }))
    .sort((a, b) => a.label.localeCompare(b.label, locale));
  countryOptionsCache.set(locale, options);
  return options;
};

let cachedTimezoneOptions: string[] | null = null;

export const getTimezoneOptions = (current = ''): string[] => {
  if (!cachedTimezoneOptions) {
    let supported: string[] = [];
    try {
      const intl = Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] };
      supported = intl.supportedValuesOf?.('timeZone') || [];
    } catch { /* Older browsers can still enter a valid IANA timezone manually. */ }
    cachedTimezoneOptions = [...new Set(['UTC', ...Object.values(LEGACY_COUNTRY_TIMEZONES), ...supported].filter(isIanaTimeZone))]
      .sort();
  }
  // Existing organizations can contain a valid IANA alias absent from the
  // browser's supportedValuesOf list. Never discard the saved selection.
  if (isIanaTimeZone(current) && !cachedTimezoneOptions.includes(current)) {
    return [...cachedTimezoneOptions, current].sort();
  }
  return cachedTimezoneOptions;
};
