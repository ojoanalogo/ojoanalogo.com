/**
 * Site-wide settings: URLs, contact details and analytics.
 * Change values here; components and pages import them, never hard-code them.
 */
export const config = {
  siteUrl: 'https://ojoanalogo.com',
  email: 'hola@ojoanalogo.com',
  /** Personal site, linked as "Mi otro yo". */
  portfolioUrl: 'https://alfon.so',
  social: {
    instagram: 'https://www.instagram.com/ojo.analogo/',
    instagramLabel: 'Instagram de ojo.analogo (se abre en una pestaña nueva)',
  },
  /** Umami. Loaded in production builds only. */
  analytics: {
    host: 'https://analytics.molecula.digital',
    websiteId: '673a9bfd-18cb-48cb-8747-de07c143b3be',
    /** Session replays and heatmaps. They must also be on in the site's settings in Umami. */
    recorder: true,
  },
} as const;
