// The data centers of Zoho. Each has its own sign-in service and its own address of the API. A sign-in tells
// which one holds the user. The app's secret and the tokens go to these addresses, so an address that an
// answer names is used only when it is in this list. Written from (read 2026-12-27):
// - https://www.zoho.com/books/api/v3/oauth/ ("Multi DC support", and `api_domain` in the answer of a token)
// - https://www.zoho.com/books/api/v3/introduction/ (the addresses of the API)
// - https://www.zoho.com/accounts/protocol/oauth/multi-dc.html and https://accounts.zoho.com/oauth/serverinfo
//   (the sign-in services)
// A data center is here when both of its addresses are stated. No page has a sign-in service for China, or an
// address of this API for the United Kingdom and Singapore.

import type { Credentials } from '@billfold/server/connector';

export interface Center {
  readonly label: string;
  readonly accounts: string;
  readonly api: string;
}

export const CENTER_NAMES = [
  'us',
  'eu',
  'in',
  'au',
  'jp',
  'ca',
  'sa',
  'ae',
] as const;
export type CenterName = (typeof CENTER_NAMES)[number];

export const CENTERS: Readonly<Record<CenterName, Center>> = {
  us: {
    label: 'United States',
    accounts: 'https://accounts.zoho.com',
    api: 'https://www.zohoapis.com',
  },
  eu: {
    label: 'Europe',
    accounts: 'https://accounts.zoho.eu',
    api: 'https://www.zohoapis.eu',
  },
  in: {
    label: 'India',
    accounts: 'https://accounts.zoho.in',
    api: 'https://www.zohoapis.in',
  },
  au: {
    label: 'Australia',
    accounts: 'https://accounts.zoho.com.au',
    api: 'https://www.zohoapis.com.au',
  },
  jp: {
    label: 'Japan',
    accounts: 'https://accounts.zoho.jp',
    api: 'https://www.zohoapis.jp',
  },
  ca: {
    label: 'Canada',
    accounts: 'https://accounts.zohocloud.ca',
    api: 'https://www.zohoapis.ca',
  },
  sa: {
    label: 'Saudi Arabia',
    accounts: 'https://accounts.zoho.sa',
    api: 'https://www.zohoapis.sa',
  },
  ae: {
    label: 'United Arab Emirates',
    accounts: 'https://accounts.zoho.ae',
    api: 'https://www.zohoapis.ae',
  },
};

/** The data center with this address of the API, or of the sign-in service. */
export const centerAt = (
  kind: 'accounts' | 'api',
  address = '',
): Center | undefined => {
  const plain = address.endsWith('/') ? address.slice(0, -1) : address;
  return Object.values(CENTERS).find(center => center[kind] === plain);
};

/** The address of a path of the API, in the data center of the user. */
export const apiUrl = ({ attributes }: Credentials, path: string): string =>
  `${attributes['api'] ?? ''}/books/v3/${path}`;
