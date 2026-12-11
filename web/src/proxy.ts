import { NextResponse, type NextRequest } from 'next/server';

// Runs on the server before every page and /api/rag request. Two jobs:
//
// 1. SITE_PASSWORD, when set, puts the whole app behind HTTP Basic auth (any user name).
//    Use it before sharing the app through a tunnel or a public host.
// 2. Requests to /api/rag/* are forwarded to the API (see next.config.ts). The API tokens
//    are added here, on the server, so they never reach the browser: ANSWER_TOKEN for
//    answers, INGEST_TOKEN for everything else. Whatever Authorization header the browser
//    sent is dropped, so the Basic password never reaches the API.

function safeEqual(a: string, b: string): boolean {
  // Constant time for equal lengths; the length itself is not secret enough to matter here.
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function passwordFrom(header: string | null): string | null {
  const match = header?.match(/^Basic\s+(.+)$/i);
  if (!match) return null;
  try {
    const decoded = atob(match[1]!);
    return decoded.slice(decoded.indexOf(':') + 1);
  } catch {
    return null;
  }
}

export function proxy(req: NextRequest) {
  const password = process.env.SITE_PASSWORD;
  if (password) {
    const given = passwordFrom(req.headers.get('authorization'));
    if (given === null || !safeEqual(given, password)) {
      return new NextResponse('Sign in to use RAG Engine.', {
        status: 401,
        headers: { 'www-authenticate': 'Basic realm="RAG Engine", charset="UTF-8"', 'cache-control': 'no-store' },
      });
    }
  }

  if (!req.nextUrl.pathname.startsWith('/api/rag/')) return NextResponse.next();

  const headers = new Headers(req.headers);
  headers.delete('authorization');
  const token = req.nextUrl.pathname.startsWith('/api/rag/v1/answers') ? process.env.ANSWER_TOKEN : process.env.INGEST_TOKEN;
  if (token) headers.set('authorization', `Bearer ${token}`);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Everything except build assets, so a password prompt never blocks CSS or scripts
  // of a page the browser already signed in to.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg).*)'],
};
