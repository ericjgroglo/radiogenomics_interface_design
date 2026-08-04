import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import '@testing-library/jest-dom/vitest';

// jsdom does not implement these, and several primitives observe layout.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function scrollIntoView() {};
}

/**
 * Serve /public from disk, so code that fetches the generated image manifest behaves the
 * same under test as it does in the browser. Without this the attribution and feature-map
 * paths silently produce empty results in tests, which would let a real regression there
 * pass unnoticed.
 */
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : String(input);
  if (url.startsWith('/')) {
    try {
      const body = readFileSync(join(process.cwd(), 'public', url), 'utf8');
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  }
  return realFetch(input, init);
}) as typeof fetch;
