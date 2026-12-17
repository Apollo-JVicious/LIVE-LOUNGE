/// <reference types="vite/client" />

/**
 * Resolves static `public/` asset URLs relative to Vite's `BASE_URL` so builds work
 * on localhost, root domains (Vercel/Cloudflare), and subpath hosts (GitHub Pages / itch.io).
 */
export function assetUrl(path: string): string {
  const base = import.meta.env.BASE_URL ?? './';
  const normBase = base.endsWith('/') ? base : `${base}/`;
  return `${normBase}${path.replace(/^\/+/, '')}`;
}
