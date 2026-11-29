export function createRouter() {
  const routes = [];

  function add(method, path, opts, handler) {
    const keys = [];
    const pattern = path.replace(/:[A-Za-z0-9_]+/g, (m) => {
      keys.push(m.slice(1));
      return '([^/]+)';
    });
    routes.push({
      method,
      path,
      keys,
      rx: new RegExp(`^${pattern}$`),
      opts: opts || {},
      handler,
    });
  }

  return {
    get: (path, opts, handler) => add('GET', path, opts, handler),
    post: (path, opts, handler) => add('POST', path, opts, handler),
    put: (path, opts, handler) => add('PUT', path, opts, handler),
    patch: (path, opts, handler) => add('PATCH', path, opts, handler),
    del: (path, opts, handler) => add('DELETE', path, opts, handler),
    delete: (path, opts, handler) => add('DELETE', path, opts, handler),
    match(method, pathname) {
      for (const route of routes) {
        if (route.method !== method) continue;
        const m = route.rx.exec(pathname);
        if (!m) continue;
        const params = {};
        route.keys.forEach((key, i) => {
          params[key] = decodeURIComponent(m[i + 1]);
        });
        return { route, params };
      }
      return null;
    },
    get size() {
      return routes.length;
    },
  };
}
