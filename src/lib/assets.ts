/**
 * Asset URLs.
 *
 * Everything in `public/` is referenced by an absolute path in source, which is correct when
 * the app is served from the domain root and wrong when it is served from a subpath such as
 * a project Pages site. Vite exposes the deploy prefix as `import.meta.env.BASE_URL`, so
 * every generated asset URL goes through here rather than being written literally.
 *
 * The generated image manifest also stores absolute paths, so it is normalized once on load
 * (see `withAssetBase`) and everything downstream stays unaware of the prefix.
 */

function base(): string {
  const b = (import.meta.env?.BASE_URL as string | undefined) ?? '/';
  return b.endsWith('/') ? b.slice(0, -1) : b;
}

/** Prefixes a `public/` path with the deploy base. Accepts leading slash or not. */
export function asset(path: string): string {
  return `${base()}/${path.replace(/^\/+/, '')}`;
}

/** Recursively rewrites any `/img/…` or `/data/…` string in a parsed manifest. */
export function withAssetBase<T>(value: T): T {
  if (typeof value === 'string') {
    return (/^\/(img|data)\//.test(value) ? asset(value) : value) as unknown as T;
  }
  if (Array.isArray(value)) return value.map(withAssetBase) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = withAssetBase(v);
    return out as T;
  }
  return value;
}
