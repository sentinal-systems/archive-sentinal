/**
 * Archive endpoint origins. Desktop uses the public endpoints directly;
 * the web build rewrites `wayback` to the estate read-only proxy
 * (/api/archive → web.archive.org) because CDX sends no CORS headers.
 * Read at call time — safe to override before first search.
 */
export const endpoints = {
  wayback: 'https://web.archive.org',
  archiveOrg: 'https://archive.org',
  ccIndex: 'https://index.commoncrawl.org',
  ytOembed: 'https://www.youtube.com/oembed',
}
