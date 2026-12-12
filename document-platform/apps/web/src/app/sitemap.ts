import type { MetadataRoute } from 'next';
import { isProductManifestEnabled, listProductManifests } from '@docconv/tool-registry';

export default function sitemap(): MetadataRoute.Sitemap {
  const base = (process.env.NEXT_PUBLIC_SITE_URL || 'https://apptoolkitlab.com').replace(/\/$/, '');
  const paths = [
    '',
    '/tools',
    '/software',
    '/automations',
    '/saas',
    '/pricing',
    '/about',
    '/blog',
    '/faq',
    '/contact',
    '/policies',
    '/privacy',
    '/data-policy',
    '/terms',
    '/refund-policy',
    ...listProductManifests()
      .filter((product) => product.published && !product.routes.web.startsWith('/app/')
        && (product.type === 'free-tool' || isProductManifestEnabled(product, process.env)))
      .map((product) => product.routes.web),
  ];

  return [...new Set(paths)].map((path) => ({
    url: `${base}${path}`,
    lastModified: new Date(),
    changeFrequency: path === '' || path === '/blog' ? 'weekly' : 'monthly',
    priority: path === '' ? 1 : path === '/tools' || path === '/software' ? 0.9 : 0.7,
  }));
}
