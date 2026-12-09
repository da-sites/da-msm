export function copyHeaders(request) {
  const headers = new Headers();
  for (const [key, value] of request.headers) {
    headers.set(key, value);
  }
  return headers;
}

export function withHeaders(response, setHeaders) {
  const headers = new Headers(response.headers);
  setHeaders(headers);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function isHtml(response) {
  const contentType = response.headers.get('Content-Type') || '';
  return contentType.split(';')[0].trim().toLowerCase() === 'text/html';
}

export async function fetchJson(url, opts) {
  const resp = await fetch(url, opts);
  if (!resp.ok) return null;
  try {
    return await resp.json();
  } catch {
    return null;
  }
}

export function notFound() {
  return new Response('Not found', { status: 404 });
}

export function errorResponse(status, message) {
  return new Response(message, { status });
}
