import { getAncestorChain } from '../inheritance/chain.js';
import { getMsmMapping } from '../inheritance/config.js';
import { MERGE_PATH_RE, mergeChain } from '../inheritance/merge.js';
import { cacheResponse, matchCached } from '../lib/cache.js';
import { copyHeaders, fetchJson } from '../lib/http.js';
import { withImageAuth } from '../lib/image-auth.js';
import { getSettings } from '../lib/settings.js';

function restOfPath(url, rest) {
  const path = `/${rest}`;
  return url.pathname.endsWith('/') && !path.endsWith('/') ? `${path}/` : path;
}

async function mergedRedirects(c, sites, path, fetchOpts) {
  const { env, org, queryString } = c;
  const results = await Promise.all(
    sites.map((s) => fetchJson(
      `${env.CONTENT_ORIGIN}/${org}/${s}${path}${queryString}`,
      fetchOpts,
    )),
  );
  const merged = mergeChain(results);
  if (!merged) return null;
  return new Response(JSON.stringify(merged), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': `public, max-age=${getSettings(env).resolvedCacheTtl}`,
    },
  });
}

async function probeAncestors(c, ancestors, path, headers) {
  const { env, org, queryString } = c;
  const probeOpts = { method: 'GET', headers, redirect: 'manual' };
  const results = await Promise.all(
    ancestors.map((ancestor) => fetch(
      `${env.CONTENT_ORIGIN}/${org}/${ancestor}${path}${queryString}`,
      probeOpts,
    ).catch(() => null)),
  );

  const winnerIdx = results.findIndex((r) => r && r.ok);
  results.forEach((r, i) => {
    if (r && i !== winnerIdx) r.body?.cancel();
  });
  return winnerIdx === -1 ? null : results[winnerIdx];
}

export async function handleContent({
  request, url, env, execCtx, params,
}) {
  const cached = await matchCached(request);
  if (cached) return withImageAuth(cached, env);

  const { org, site } = params;
  const path = restOfPath(url, params.path);
  const search = url.searchParams.toString();
  const c = {
    request, env, execCtx, org, queryString: search ? `?${search}` : '',
  };
  const respond = (response) => cacheResponse(c, withImageAuth(response, env));

  const body = request.body ? await request.arrayBuffer() : null;
  const headers = copyHeaders(request);
  const fetchOpts = {
    method: request.method, headers, body, redirect: 'manual',
  };

  const mapping = await getMsmMapping(org, headers, env);
  const ancestors = getAncestorChain(mapping, site, getSettings(env).maxInheritanceDepth);

  if (ancestors.length && MERGE_PATH_RE.test(path)) {
    const merged = await mergedRedirects(c, [site, ...ancestors], path, fetchOpts);
    if (merged) return respond(merged);
  }

  const satelliteResponse = await fetch(
    `${env.CONTENT_ORIGIN}/${org}/${site}${path}${c.queryString}`,
    fetchOpts,
  );
  if (satelliteResponse.status !== 404) return respond(satelliteResponse);
  if (!ancestors.length) return satelliteResponse;

  const inherited = await probeAncestors(c, ancestors, path, headers);
  return inherited ? respond(inherited) : satelliteResponse;
}
