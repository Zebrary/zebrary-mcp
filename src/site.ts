import type { Lang, Offer } from './catalog';

export const SITE = 'https://zebrary.io';
export const CONTACT = 'hello@zebrary.io';

export const offerUrl = (offer: Offer, lang: Lang): string =>
  `${SITE}${lang === 'en' ? '/offers/' : '/fr/offres/'}${offer.slug}`;

export const pricingUrl = (lang: Lang): string => `${SITE}${lang === 'en' ? '/pricing' : '/fr/tarifs'}`;
