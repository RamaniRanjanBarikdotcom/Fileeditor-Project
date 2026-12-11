import { featureEnabled } from '@docconv/shared-types';

export function blogStudioFlags(get: (key: string) => string | undefined) {
  const enabled = (key: string) => featureEnabled(get(key));
  const blogStudio = enabled('FEATURE_BLOG_STUDIO');
  const blogStudioFullSuite = blogStudio && enabled('FEATURE_BLOG_STUDIO_FULL_SUITE');
  return {
    blogStudio,
    blogStudioFullSuite,
    blogStudioCheckout: blogStudio && enabled('FEATURE_BLOG_STUDIO_CHECKOUT'),
    blogStudioImages: blogStudio && enabled('FEATURE_BLOG_STUDIO_IMAGES'),
    blogStudioPublishing: blogStudioFullSuite && enabled('FEATURE_BLOG_STUDIO_PUBLISHING'),
    blogStudioScheduler: blogStudioFullSuite && enabled('FEATURE_BLOG_STUDIO_SCHEDULER'),
    blogStudioScraping: blogStudioFullSuite && enabled('FEATURE_BLOG_STUDIO_SCRAPING'),
    blogStudioByok: blogStudioFullSuite && enabled('FEATURE_BLOG_STUDIO_BYOK'),
    blogStudioSync: blogStudioFullSuite && enabled('FEATURE_BLOG_STUDIO_SYNC'),
    blogStudioAnalytics: blogStudioFullSuite && enabled('FEATURE_BLOG_STUDIO_ANALYTICS'),
  };
}
