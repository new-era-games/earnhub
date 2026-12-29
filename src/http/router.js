export function createRouter() {
  const routes = [];
  const add = (method, pattern, handler) => {
    routes.push({ method, pattern, parts: pattern.split('/').filter(Boolean), handler });
  };
  return {
    add,
    get: (p, h) => add('GET', p, h),
    post: (p, h) => add('POST', p, h),
    patch: (p, h) => add('PATCH', p, h),
    delete: (p, h) => add('DELETE', p, h),
    match(method, pathname) {
      const parts = pathname.split('/').filter(Boolean);
      const wanted = method === 'HEAD' ? 'GET' : method;
      for (const route of routes) {
        if (route.method !== wanted) continue;
        if (route.parts.length !== parts.length) continue;
        const params = {};
        let matched = true;
        for (let i = 0; i < route.parts.length; i += 1) {
          const p = route.parts[i];
          if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(parts[i]);
          else if (p !== parts[i]) { matched = false; break; }
        }
        if (matched) return { handler: route.handler, params, pattern: route.pattern };
      }
      return null;
    },
    get routes() { return routes.map((r) => `${r.method} ${r.pattern}`); },
  };
}
