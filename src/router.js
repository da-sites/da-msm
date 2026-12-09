function compile(pattern) {
  const segments = pattern.split('/').filter(Boolean);
  return segments.map((segment) => {
    if (segment.startsWith('*')) return { wildcard: segment.slice(1) };
    if (segment.startsWith(':')) return { param: segment.slice(1) };
    return { literal: segment };
  });
}

function matchSegments(compiled, parts) {
  const params = {};
  for (let i = 0; i < compiled.length; i += 1) {
    const segment = compiled[i];
    if (segment.wildcard !== undefined) {
      params[segment.wildcard] = parts.slice(i).join('/');
      return params;
    }
    if (i >= parts.length) return null;
    if (segment.literal !== undefined) {
      if (segment.literal !== parts[i]) return null;
    } else {
      params[segment.param] = parts[i];
    }
  }
  return compiled.length === parts.length ? params : null;
}

export class Router {
  constructor() {
    this.routes = [];
  }

  add(method, pattern, handler) {
    this.routes.push({ method, compiled: compile(pattern), handler });
    return this;
  }

  match(method, pathname) {
    const parts = pathname.split('/').filter(Boolean);
    for (const route of this.routes) {
      if (route.method === '*' || route.method === method) {
        const params = matchSegments(route.compiled, parts);
        if (params) return { handler: route.handler, params };
      }
    }
    return null;
  }
}
