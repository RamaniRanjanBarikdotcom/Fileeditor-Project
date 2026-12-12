import type { NextConfig } from 'next';
import bundleAnalyzer from '@next/bundle-analyzer';

// React's development build needs eval() to reconstruct call stacks; production
// never does, so 'unsafe-eval' is added only outside production.
const scriptSources = [
  "'self'",
  "'unsafe-inline'",
  ...(process.env.NODE_ENV === 'production' ? [] : ["'unsafe-eval'"]),
  'https://checkout.razorpay.com',
];

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src ${scriptSources.join(' ')}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' blob: https://api.razorpay.com https://*.razorpay.com",
  "worker-src 'self' blob:",
  "frame-src 'self' https://api.razorpay.com https://*.razorpay.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://api.razorpay.com https://*.razorpay.com",
  "frame-ancestors 'none'",
  'upgrade-insecure-requests',
].join('; ');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: [
    '@docconv/shared-types',
    '@docconv/tool-registry',
    '@docconv/processing-core',
  ],
  async rewrites() {
    const core = (process.env.INTERNAL_API_URL || 'http://localhost:4201').replace(/\/$/, '');
    const blog = process.env.BLOG_STUDIO_API_URL?.replace(/\/$/, '');
    return [
      ...(blog ? [
        { source: '/api/v1/blog-studio/subscription/:path*', destination: `${core}/api/v1/blog-studio/subscription/:path*` },
        { source: '/api/v1/blog-studio/:path*', destination: `${blog}/api/v1/blog-studio/:path*` },
      ] : []),
      { source: '/api/v1/:path*', destination: `${core}/api/v1/:path*` },
    ];
  },
  async headers() {
    return [
      {
        source: '/tools/:slug',
        headers: [{ key: 'CDN-Cache-Control', value: 'public, s-maxage=300, stale-while-revalidate=3600' }],
      },
      {
        source: '/pdfjs/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=3600, stale-while-revalidate=86400' }],
      },
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: contentSecurityPolicy },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), payment=(self)',
          },
          ...(process.env.NODE_ENV === 'production'
            ? [
                {
                  key: 'Strict-Transport-Security',
                  value: 'max-age=31536000; includeSubDomains; preload',
                },
              ]
            : []),
        ],
      },
    ];
  },
};

export default bundleAnalyzer({ enabled: process.env.ANALYZE === 'true', openAnalyzer: false })(nextConfig);
