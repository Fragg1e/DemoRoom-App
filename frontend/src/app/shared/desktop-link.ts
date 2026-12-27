export function desktopDemoLink(origin: string, path: string | undefined): string | null {
  if (!path || !/^\/(?:s|listen)\/[A-Za-z0-9_-]{43}$/.test(path)) return null;
  return 'demoroom://open?url=' + encodeURIComponent(origin + path);
}
