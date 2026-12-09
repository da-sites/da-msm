import { Router } from './router.js';
import { handleContent } from './routes/content.js';
import { errorResponse, notFound } from './lib/http.js';

export function createRouter() {
  return new Router()
    .add('*', '/:org/:site/*path', handleContent);
}

const router = createRouter();

export default {
  async fetch(request, env, execCtx) {
    const url = new URL(request.url);
    const match = router.match(request.method, url.pathname);
    if (!match) return notFound();

    try {
      return await match.handler({
        request, env, execCtx, url, params: match.params,
      });
    } catch (e) {
      console.error('unhandled error', request.method, url.pathname, e);
      return errorResponse(500, 'Internal Server Error');
    }
  },
};
