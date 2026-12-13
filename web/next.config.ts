import path from 'node:path';
import type { NextConfig } from 'next';

// The API runs separately (npm start in the repo root). The browser only talks to this app, which
// forwards /api/rag/* there, so there is no CORS to configure. Read at build time.
const api = (process.env.RAG_API_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');

// Content-Security-Policy: only this origin may supply scripts, styles, fonts, images and
// requests; nothing may frame the app. Next.js inlines its bootstrap scripts, so script-src
// keeps 'unsafe-inline' (nonces would force every page to render per request). The dev server
// also needs eval for fast refresh.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  'upgrade-insecure-requests',
].join('; ');

const nextConfig: NextConfig = {
  // Lets a second build (e.g. for screenshots) live beside the one being served.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // The repo root has its own lockfile; this app is its own project.
  turbopack: { root: path.resolve(import.meta.dirname) },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        ],
      },
    ];
  },
  async redirects() {
    // The walkthrough used to live at /how; it is the home page now.
    return [{ source: '/how', destination: '/', permanent: true }];
  },
  async rewrites() {
    // The recorded walkthrough (NEXT_PUBLIC_DEMO=1) has no API to forward to.
    if (process.env.NEXT_PUBLIC_DEMO === '1') return [];
    return [{ source: '/api/rag/:path*', destination: `${api}/:path*` }];
  },
};

export default nextConfig;
