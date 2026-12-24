export function shareState(path: unknown): { returnTo?: string } {
  return typeof path === 'string' && /^\/(?:s|join|sets)\/[A-Za-z0-9_-]{43}$/.test(path) ? { returnTo: path } : {};
}
