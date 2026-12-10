import path from 'node:path';
import type { NextConfig } from 'next';

// The API runs separately (npm start in the repo root). The browser only talks to this app, which
// forwards /api/rag/* there, so there is no CORS to configure. Read at build time.
const api = (process.env.RAG_API_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');

const nextConfig: NextConfig = {
  // The repo root has its own lockfile; this app is its own project.
  turbopack: { root: path.resolve(import.meta.dirname) },
  async rewrites() {
    return [{ source: '/api/rag/:path*', destination: `${api}/:path*` }];
  },
};

export default nextConfig;
