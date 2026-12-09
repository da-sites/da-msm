import { isHtml, withHeaders } from './http.js';

export function withImageAuth(response, env) {
  if (!response.ok || !isHtml(response)) return response;
  return withHeaders(response, (headers) => {
    headers.set('x-html2md-img-src', new URL(env.CONTENT_ORIGIN).hostname);
  });
}
