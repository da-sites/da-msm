# DA MSM - Multi-Site Management for Edge Delivery Services

A Cloudflare Worker that brings Multi-Site Management (MSM) inheritance capabilities to Adobe Edge Delivery Services, enabling content inheritance patterns similar to AEM's blueprint/livecopy architecture.

## What is Multi-Site Management (MSM)?

Multi-Site Management (MSM) is a content management pattern that allows organizations to manage multiple websites efficiently by creating relationships between a base site (aka blueprint) and satellites (aka live copies). Key benefits include:

- **Content Reuse**: Share content across multiple sites while maintaining consistency
- **Efficient Updates**: Changes to the blueprint can be rolled out to live copies
- **Selective Overrides**: Live copies can override specific content while inheriting the rest

When content is requested from a satellite that doesn't exist or has been deleted, the system inherits from its base site. A base can itself be the satellite of another base, so inheritance can chain across multiple levels (e.g. a store site inherits from a country site, which inherits from a global site).

### What makes MSM on Edge Delivery different?
- **Transparency in authoring**: Only the content that is _truly unique_ to the satellite exists in the satellite. This creates immediate clarity when browsing this content.
- **Multi-level inheritance**: Satellites can chain through multiple base levels (e.g. store → country → global), with each level able to override only what's unique to it.
- **Inherited redirects support**: Redirects from every ancestor in the chain are merged with the satellite's own redirects. Rows from a closer (more satellite-side) site take precedence over the same key from a more distant ancestor.
- **De-prioritized Localization**: Due to DA's existing and extensive localization feature-set, DA MSM is targeted at brand experience inheritance. We believe the two features are complementary.

## What This Worker Does

This Cloudflare Worker replicates the MSM inheritance behavior for Edge Delivery Services by:

1. **Intercepting content requests** in the format `/org/site/path`
2. **Attempting a satellite fetch** from the requested site location
3. **Looking up the MSM config** from the DA admin API to resolve the full chain of ancestor (base) sites
4. **Inheriting from the ancestor chain on 404**, walking up through each base in order until one resolves
5. **Merging redirects across the whole ancestor chain** (closer sites win on duplicate keys)
6. **Preserving request context** (headers, query parameters, and authentication) on the direct satellite request. The worker holds no credentials of its own — see [Authentication](#authentication).
7. **Localizing configured locales**: filling in `{{key}}` placeholders and moving upstream locale links to the requested locale (see [Locales](#locales-placeholders-and-links))
8. **Caching resolved responses at the edge** for repeat requests (see [Response Caching](#response-caching))

### Request Flow

```
┌─────────────────────────────────────────────────────────┐
│  Edge Delivery Services Site                            │
│  (content source configured to use this worker)         │
└─────────────────────┬───────────────────────────────────┘
                      │
                      ▼
┌─────────────────────────────────────────────────────────┐
│  DA MSM Worker                                          │
│  https://da-msm.adobeaem.workers.dev                    │
└─────────────────────┬───────────────────────────────────┘
                      │
                      ▼
┌─────────────────────────────────────────────────────────┐
│  Try Satellite: /acme/us-store/content/page             │
│  Status: 404                                            │
└─────────────────────┬───────────────────────────────────┘
                      │
                      ▼ MSM config lookup resolves the ancestor chain:
                      │   us-store → na-region → global-site
                      ▼
┌─────────────────────────────────────────────────────────┐
│  Try Ancestor 1: /acme/na-region/content/page           │
│  Status: 404                                            │
└─────────────────────┬───────────────────────────────────┘
                      │
                      ▼
┌─────────────────────────────────────────────────────────┐
│  Try Ancestor 2: /acme/global-site/content/page         │
│  Status: 200 ✓                                         │
└─────────────────────────────────────────────────────────┘
```

All ancestors in the chain are probed **in parallel**, and the first ok response found (nearest to the satellite) is returned. The chain is capped at a fixed maximum depth with cycle detection, so a misconfigured loop (e.g. A → B → A) can't cause infinite lookups.

### Pointing a site at the worker

Set the worker as the site's content source through the configuration service (per [Adobe's MSM documentation](https://www.aem.live/docs/ew/administering/multi-site-manager)):

```json
PUT https://admin.hlx.page/config/{org}/sites/{site}.json

"content": {
  "source": {
    "type": "markup",
    "url": "https://da-msm.your-domain.workers.dev/{org}/{site}/"
  }
}
```

A site's content source is immutable once bound — an in-place `PUT` returns
`409`, so moving an existing site means `DELETE` then `PUT`, which mints a new
`contentBusId` and empties the content bus. Re-publish afterwards.

> Older setups mounted the worker with an `fstab.yaml` mountpoint
> (`mountpoints: { /: https://…/acme/store-1 }`). That still appears in some
> examples below; the configuration service above is the current route —
> `fstab.yaml` is no longer required for new sites (see the
> [FAQ](https://www.aem.live/docs/faq#what-is-fstabyaml)).

### MSM Config Setup

The base-to-satellite mapping is managed in the DA config UI at `da.live/config#/{org}/` under the **msm** tab. The sheet has three columns:

`source` / `linked` are also supported aliases for `base` / `satellite`, matching the MSM app. Rows can mix naming schemes; `base` / `satellite` take precedence when non-null.

| base | satellite | title |
|---|---|---|
| global-site | | Global Site (base) |
| global-site | na-region | North America (region) |
| na-region | store-1 | Store 1 |
| na-region | store-2 | Store 2 |

- **base**: The base (blueprint) site repo name
- **satellite**: The satellite (live copy) site repo name (empty for the base entry itself)
- **title**: A human-readable label

A row's `base` can itself appear as a `satellite` in another row (as `na-region` does above), which is what forms a multi-level chain: `store-1 → na-region → global-site`. The worker walks the full chain, up to a fixed maximum depth, with cycle detection to guard against misconfigured loops.

The worker fetches this config from the DA admin API and caches it in memory (5-minute TTL).

### How It Works

1. **Author Preview Request**: An author sends a preview request to Edge Delivery for a satellite page
2. **Worker Request**: Edge Delivery requests the content from the MSM worker
3. **Satellite Content Request**: The worker requests the satellite content from DA
4. **Content Overridden**: If the content has been overridden in the satellite, this content is sent back to Edge Delivery
5. **Inherit from the Ancestor Chain**: If the content has not been overridden (satellite returns 404), the worker resolves the satellite's full ancestor chain from the MSM config and probes every ancestor in parallel, returning content from the nearest ancestor that resolves

> Inheritance resolves when **admin fetches the content**, not at delivery. An
> inherited page still needs its own `preview` / `live` call on the satellite
> before visitors can see it — publishing a base page does not publish it across
> satellites on its own. With many satellites, that is one call per satellite per
> path.

### Authentication

The worker holds no credentials. It copies the incoming request's headers
through to `CONTENT_ORIGIN` and `ADMIN_ORIGIN`, so **DA sees whatever the caller
sent** — and DA is not anonymously readable, so a request that arrives without
credentials comes back `401`.

When the AEM admin fetches content on your behalf, it does **not** forward the
`Authorization` header you sent it. That header authenticates you *to admin*.
Admin forwards **`x-content-source-authorization`**, and presents it to the
content source as `Authorization`.

So every `preview` / `live` call against a site behind this worker needs both:

```bash
curl -X POST "https://admin.hlx.page/preview/{org}/{site}/main/{path}" \
  -H "authorization: Bearer $TOKEN" \
  -H "x-content-source-authorization: Bearer $TOKEN"
```

```js
const headers = {
  authorization: `Bearer ${TOKEN}`,                    // authenticates you to admin
  'x-content-source-authorization': `Bearer ${TOKEN}`, // forwarded to the content source
};
```

Sending both is harmless for a site that sits directly on `content.da.live`, so
there is no need to branch on whether the worker is in the path.

#### DA-hosted images

EDS downloads images into the media bus during preview. By default, BYOM only
forwards content-source authorization to images on the content source's own
host. The worker and DA image URLs use different hosts, so successful HTML
responses include:

```http
x-html2md-img-src: content.da.live
```

The host is derived from `CONTENT_ORIGIN`. This also applies to cached HTML and detached pages.
Only the configured DA content host is allowed, not arbitrary external image
hosts. The preview request must still supply `x-content-source-authorization`.
See [BYOM image authentication](https://www.aem.live/developer/byom#image-authentication-for-byom-content-sources).

After deploying this change, preview and publish affected satellite pages again
to re-ingest images previously rendered as `about:error`.

#### Troubleshooting

If preview or publish returns `401` and the error names the worker:

```
[admin] Unable to fetch '/some/path.md' from 'html2md': (401) -
not authenticated to access resource: https://da-msm.…workers.dev/{org}/{site}/some/path
```

…the credential never reached the worker. Add
`x-content-source-authorization`. The worker is behaving correctly — it
forwarded what it received, which was nothing.

### Redirect Inheritance

When a request targets a redirect resource (`/redirects` or `/redirects.json`), the worker merges redirects across the satellite and its entire ancestor chain rather than using 404 fallback:

1. Redirects for the satellite and every ancestor in its chain are fetched **in parallel**
2. Rows are merged using the first column (the source URL) as the key, starting from the most distant ancestor and applying nearer sites on top
3. Where the same key exists at multiple levels, the row from the site **closest to the satellite wins**
4. The merged result is returned as a single JSON response

```
┌───────────────────────────────────────────────────────────┐
│  global-site redirects (/acme/global-site/redirects)      │
│  /old-about  →  /about                                    │
│  /old-help   →  /help                                     │
│  /old-legal  →  /legal                                    │
└──────────────────────┬────────────────────────────────────┘
                       │  merge (most distant ancestor first)
                       ▼
┌───────────────────────────────────────────────────────────┐
│  na-region redirects (/acme/na-region/redirects)          │
│  /old-help   →  /na/help              ← overrides global  │
└──────────────────────┬────────────────────────────────────┘
                       │  merge (nearer ancestor wins on conflict)
                       ▼
┌───────────────────────────────────────────────────────────┐
│  store-1 redirects (/acme/store-1/redirects)              │
│  /old-about  →  /store-1/about        ← overrides global  │
│  /promo      →  /store-1/sale         ← satellite-only    │
└──────────────────────┬────────────────────────────────────┘
                       │  satellite wins on conflict
                       ▼
┌───────────────────────────────────────────────────────────┐
│  Merged result                                            │
│  /old-about  →  /store-1/about        (satellite)         │
│  /old-help   →  /na/help              (na-region)         │
│  /old-legal  →  /legal                (global-site)        │
│  /promo      →  /store-1/sale         (satellite)         │
└───────────────────────────────────────────────────────────┘
```

If a site in the chain has no redirects, it's simply skipped in the merge; if none of them do, an empty result is returned.

### Locales: placeholders and links

Content rolled out from one locale to another (for example global → `/en-nl` → `/nl-nl`) can keep `{{key}}` placeholders and links to the upstream locale in DA. For configured locales, the worker fills in the placeholders and moves those links to the requested locale when admin fetches a page for preview. DA content is never changed. Publishing copies the previewed page to live, so live gets the same result.

#### Setup

Most sites use the worker as an **overlay**, so their content source stays on DA. Admin tries the overlay first and falls back to the content source when the overlay returns `401`, `403` or `404`. Site admins can set it themselves, also on sites that use the source bus:

```json
PUT https://admin.hlx.page/config/{org}/sites/{site}.json

"content": {
  "source": { ... unchanged ... },
  "overlay": {
    "type": "markup",
    "url": "https://da-msm.your-domain.workers.dev/localize/{org}/{site}/"
  }
}
```

The `/localize/{org}/{site}/{path}` route answers `GET` only (`405` otherwise):

- An HTML or JSON page in a configured locale: `200` with the page, localized or as DA has it, so admin doesn't fetch it again.
- A path outside every locale, another kind of file (images, PDFs), or a page DA answers with `401`, `403` or `404`: `404`, so admin uses the site's own content source.
- Author and config errors: `422`. Anything that can't be read, including a site config the caller can't read: `424`, even for paths that would otherwise be `404`, because the site config is needed to tell them apart. It never returns `5xx`.

Like the content source, the overlay needs the `x-content-source-authorization` header on preview calls (see [Authentication](#authentication)).

Sites that already use the worker as their content source (MSM sites) get the same localization from the inheritance route, for pages they own and pages they inherit. The locale and placeholder values always come from the requested site.

#### Configuration

Add an `msm-locales` sheet to the site's DA config at `da.live/config#/{org}/{site}/`:

| locale | placeholders | links-from |
|---|---|---|
| /en-nl | | /global |
| /nl-nl | | /global, /en-nl |

- **locale**: the locale folder. The longest matching folder wins (`/eu/nl-nl` over `/eu`), and only whole folders match (`/nl-nl` doesn't match `/nl-nlx`). The locale comes from the requested page, never from the ancestor site it was inherited from.
- **placeholders**: optional path of the placeholder sheet, default `{locale}/placeholders.json`. It must be a plain `.json` path in the site.
- **links-from**: comma-separated upstream locale folders whose links move to this locale. Leave it empty to turn off link localization for the locale. The site root (`/`) can't be a `links-from` folder, because that would move every root-relative link, including shared ones such as `/media/` or `/fragments/`.

The site config is read with the caller's credentials for every GET, including images and other files, and isn't cached, so a change applies on the next preview; that's one extra DA admin call per request. The one exception is redirects (`/redirects.json`) on the inheritance route: they are never localized, so they don't read it. The overlay reads it for `/redirects.json` too. When the config can be read, it returns `404` there (outside every locale), so admin falls back to the content source; with a root locale (`/`), `/redirects.json` is inside it and is served from DA, with only `{{key}}` placeholders replaced (JSON links aren't moved). A site without a config has no locales, and paths without a row are served as before. A config that can't be read fails every such request, because the worker can't tell which paths are locale paths without it: `401` stays `401` on the inheritance route (`424` on the overlay, where admin would otherwise fall back), anything else that can't be read is `424`, and a config that isn't a valid sheet is `422`. Admin only falls back to the content source on `401`, `403` and `404`, so while the config can't be read, previews through the overlay fail, including `/redirects.json` and redirected paths. Publish copies the preview and doesn't call the overlay.

#### Placeholders

The rules are the ones da-nx used when it filled in placeholders during rollout, so existing content keeps working.

- The placeholder sheet has `key`/`value` columns (`Key`/`Text` also work). For a multi-sheet workbook, only the first sheet is read. Values come from the requested site only.
- Sheets are read only for pages that contain placeholders. If the `placeholders` column is blank and the site has no default sheet, placeholders are left as they are. If the column names a sheet that doesn't exist, preview fails with `422`. A sheet that can't be read fails preview with `424` on both routes.
- `{{country}}` and `{{ country }}` are the same. Keys start with a letter and may contain letters, digits, `_`, `.` and `-`.
- Values may only contain letters and digits in any script, spaces, and `. , ' -`, up to 100 characters. Duplicate keys, empty values, other characters and incomplete (paginated) sheets are errors.
- Placeholders are replaced in text (including metadata blocks), in `alt` and `title` on `<img>`, in `title` on `<a>`, in `href` on `<a>` and in `src` on `<img>`. Placeholders anywhere else are left unchanged, including other attributes, `<script>`, `<style>`, `<template>` and similar elements, and the `da-metadata` block.
- In a link, and in text that looks like a link (starts with `/` or `http(s)://`), a placeholder must come after the start of the link and its host, for example `/shipping/{{countryCode}}/`, and its value may only contain `A-Z`, `a-z`, `0-9` and `-`. URL-encoded braces (`%7B%7BcountryCode%7D%7D`) in `href` and `src` count too.
- JSON sheets get placeholders replaced in their string cells; keys, other types and `:` properties are kept.
- A page that uses a key without a value, breaks a rule above, or has a placeholder split by formatting (`{{<strong>country</strong>}}`) fails preview with `422`, naming the problem and where it is.

#### Links

After placeholders are filled in, each `<a href>` that points into a `links-from` folder moves to the locale, keeping the rest of the path, the query and the fragment. With the sheet above, `/en-nl/shipping?x=1` becomes `/nl-nl/shipping?x=1` on `/nl-nl` pages.

- Only root-relative links and links to the site's own `*--{site}--{org}.aem.page`, `.aem.live`, `.hlx.page` and `.hlx.live` hosts move. Other hosts, relative links, `mailto:` and `#` links don't.
- Links already in the locale stay. A link owned by a longer configured locale folder that is not in `links-from` stays too.
- Link text that repeats the old link is updated. Other link text is not.
- Links inside `<script>`, `<template>` and similar elements, and in the `da-metadata` block, are not changed.

Pages are parsed with [linkedom](https://github.com/WebReflection/linkedom) and re-serialized only when something changed, so pages without placeholders or links to move are returned exactly as DA sent them.

#### Preview, publish and caching

Localized pages are never stored in the response cache, and conditional request headers aren't forwarded for them, so every preview uses the current page and placeholder values. Changing a placeholder value needs a new preview, and a publish to reach live.

#### Migrating from rollout placeholders

da-nx used to fill in placeholders during rollout, from `/.da/rollout-placeholders.json`. For each site that used it:

1. Move each locale tab's `key`/`value` rows to that locale's placeholder sheet, for example the `nl-nl` tab to `/nl-nl/placeholders.json`.
2. Add a row per locale to the site's `msm-locales` sheet.
3. Set the overlay (or, for MSM sites, keep the worker as the content source).

Pages filled in by earlier rollouts keep their filled-in values until they are rolled out again.

## Usage

### URL Structure

```
https://da-msm.your-domain.workers.dev/{org}/{site}/{path}
```

**Parameters:**
- `org`: Your organization identifier (e.g., "acme")
- `site`: The satellite site to fetch from (e.g., "us-site")
- `path`: The content path being requested

The ancestor chain (base, base-of-base, etc.) is resolved automatically from the org's MSM config.

## Use Cases

### 1. Brand Hierarchy

Sub-brands can inherit content from parent brands:

```yaml
mountpoints:
  /: https://da-msm.worker.dev/acme/subbrand
```

### 2. Staging/Production Inheritance

Development sites can inherit production content:

```yaml
mountpoints:
  /: https://da-msm.worker.dev/acme/dev
```

## Response Caching

In addition to the in-memory MSM config cache, the worker uses Cloudflare's colo-local Cache API (`caches.default`) to cache resolved responses for repeat `GET` requests:

> The Cache API only works on custom domains. On a `*.workers.dev` URL, `cache.match` never hits and `cache.put` is a no-op, so response caching is inactive and every request walks the chain. The in-memory MSM config cache still applies. Serve the worker from a custom domain or route to enable response caching.

- On a `GET` request, the worker first checks the cache and returns a hit immediately, skipping the satellite fetch, ancestor probing, and any merging entirely. Pages in a configured locale are never read from or stored in the cache, so the site's `msm-locales` config is read before the cache check (see [Locales](#locales-placeholders-and-links)).
- A response is only cached if it's a `GET`, the upstream response was successful (`response.ok`), and the response has no `Set-Cookie` header and no `Cache-Control: no-store` or `Cache-Control: private` directive.
- Cached (and merged-redirect) responses are stored with `Cache-Control: public, max-age=300` (5 minutes) if the upstream didn't already set its own `Cache-Control`.

This means a change to content, redirects, or the MSM config itself may take up to 5 minutes to be reflected in a given Cloudflare colo, even though the in-memory MSM config cache is refreshed independently.

## Environments

Production deploys the `da-msm` worker. A [Preview](https://developers.cloudflare.com/workers/previews/) is an isolated copy of that worker for one branch, with its own URL. Previews use the production DA origins. Deploy one only when a branch needs it.

`cloudflare.config.ts` returns one configuration. `ctx.isPreview` selects the values that differ in a preview.

Optional tuning vars (positive integers; invalid or missing values fall back to the defaults shown):

| Var | Default | Meaning |
|---|---|---|
| `MSM_CONFIG_TTL_SECONDS` | `300` | In-memory cache of the org MSM config |
| `RESOLVED_CACHE_TTL_SECONDS` | `300` | Default `Cache-Control` max-age for cached and merged responses |
| `MAX_INHERITANCE_DEPTH` | `6` | Maximum number of ancestors walked |

`CONNECTORS` (JSON) is the hand-maintained allow list of translation connectors that the gateway serves, as `{ [id]: { version, integrity } }`. Production starts empty. Previews list the `sample` connector from [adobe/aem-translation-connectors](https://github.com/adobe/aem-translation-connectors). Copy `version` and `integrity` from the connector's published `dist/connector.json`.

The gateway also uses `AEM_ADMIN_ORIGIN` (Helix 5/6 detection), `AEM_API_ORIGIN` (Helix 6 permissions), and the `CREDENTIALS` KV namespace (credential store). The KV binding has no id in production, so the first deploy creates the namespace. Previews do not create one, so all previews share the `da-msm-preview-credentials` namespace, bound by id.

The `PLATFORM_CREDENTIALS` worker secret holds the credentials of the `platform-credential` auth
profile. It is set outside `cloudflare.config.ts`, so a deploy does not need it; without it, that
profile denies every connector.

## Code Layout

```
src/
  index.js            worker entry: route table, catch-all wrapper
  router/Router.js    minimal router: literal, :variable and trailing * segments
  content/            /{org}/{site}/{path}: handler, redirects merge, ancestor probing,
                      locale placeholders and links
  localize/           /localize/{org}/{site}/{path}: overlay route for locale placeholders and links
  gateway/            translation gateway under /gateway: index.js exports the route handlers,
                      connectors/, credentials/, and egress/ routes (egress/auth/ holds the
                      auth profiles); shared/ CORS, JSON error shape,
                      caller auth, backend reads and write check, translation config, manifests,
                      bounded stream reads
  inheritance/        MSM config lookup, ancestor chain, sheet merge
  support/context.js  per-request context: env, settings, logger, execCtx
  wrappers/           catch-all: exceptions become responses
  lib/                http, response cache, image auth, settings
```

Register routes in `src/index.js`. Routes match in registration order, so register a specific
route such as `/gateway/egress` before the `/:org/:site/*` content route. A handler is
`(context, info) => Response`. `context` holds `env`, `settings`, `log` and `execCtx`. `info`
holds `request`, the route variables (`org`, `site`, `path`) and `queryString`. An error with a
`statusCode` becomes that status; any other error becomes a logged `500`.

Gateway routes use `gatewayRoute` from `src/gateway/shared/response.js`. It answers CORS preflights,
rejects unlisted methods with `405`, and adds CORS headers. Gateway errors use one JSON shape:
`{ "error": "<code>", "message": "..." }`.

### Translation gateway

`GET /gateway/connectors` returns the `CONNECTORS` allow list as `{ "connectors": { [id]: { version, integrity } } }`.
It is public and cached for 5 minutes. Browsers load each connector's `connector.js` from
jsDelivr at that exact version and verify it against `integrity`.
In dev mode, an entry can be `{ version, url }` instead (see [Unpublished connectors](#unpublished-connectors)).

The gateway reads each connector's manifest from `src/gateway/manifests/`, never from the network.
`getManifest` returns the bundled `{id}@{version}.json` only if its `integrity` and `version` match
the `CONNECTORS` entry, and fails with `502 backend-error` otherwise.

To add or bump a connector:

1. Build it at a pinned commit of `adobe/aem-translation-connectors` (`npm ci`, then `npm run build -w connectors/{id}`).
2. Copy `connectors/{id}/dist/connector.json` to `src/gateway/manifests/{id}@{version}.json`.
3. Write `{id}@{version}.source.json` next to it with `repository`, the full `commit` and the `path` of the built file.
4. Import the manifest in `src/gateway/manifests/index.js`.
5. Add `{ version, integrity }` to `CONNECTORS` in `cloudflare.config.ts`.

This is temporary. Once the connector packages are published to npm, `src/gateway/manifests/index.js`
imports the npm packages instead and the vendored files go away.

`POST /gateway/credentials` stores a vendor credential and returns an opaque id. `DELETE /gateway/credentials/{id}?org=&site=`
deletes one. Both need the user's IMS token and write on the site's `/.da/loc/config/translation.json`.
The gateway does not verify the token itself: the write check calls DA (Helix 5) or AEM (Helix 6) with
it, and a backend `401` becomes `401 unauthenticated`. A record replaced with `replaces` expires after
one hour. A stored record holds `org`, `site`, `connector`, `field`, `value` and `createdAt`
(plus `expiresAt` once replaced), and no user identity. A request body over 64 KiB is rejected with
`413`, and a `value` over 8 KiB with `400`. Ids must be credential ids (`cred_` plus base64url, at
most 128 characters), and an api-key `value` may not contain line breaks.

`GET /gateway/credential-health?org=&site=` reports, per connector and credential field in the site's own
translation config, whether the id is `set`, `not-set`, or `invalid`. It never returns values or ids.
A site that points at another site's config gets `{ "use": "<site>", "connectors": {} }`.
Config files are read with the user's token and revalidated with their ETag when the backend sends one.

`POST /gateway/egress` is the only path from a connector to its vendor. On every call it checks, in order:
write on every `scope.locations` path, that each is a target location in `locations.json`, that the
effective translation config and `CONNECTORS` both list the connector, and that the URL host is in the
manifest's `egressHosts`. Only `Accept`, `Accept-Language`, `Content-Type`, `If-Match`,
`If-None-Match`, and `If-Modified-Since` are forwarded as request headers; any other header in the
call fails with `400 header-not-allowed`, unless the manifest lists it in `egressHeaders`
(names such as `Authorization`, `Cookie`, `User-Agent`, `X-Forwarded-*`, and `CF-*` are never
allowed). It then adds the credentials with the manifest's auth profile (`api-key-header`,
`token-exchange`, `oauth-client-credentials`, or `platform-credential`) and forwards the call. The gateway does not
follow redirects: a `3xx` goes back to the connector, which can send a new egress call to the `Location`. Locations whose first segment is reserved (`.da`)
are rejected. Single-label and reserved
host names (`localhost`, `.local`, `.internal`, and similar) are denied even when listed, and wildcards that cover a public suffix or a shared hosting domain
(`*.com`, `*.co.uk`, `*.workers.dev`) are ignored. The
deadline is at most 30 seconds, and request and response bodies are capped at 10 MB.

A call with an empty `scope.locations` is a config-scope call, such as `languages` or `choices` while
an author edits the translation config. It needs write on the site's
`/.da/loc/config/translation.json` instead of the location checks (`403 forbidden-config`). When
the site's config points at another site with `use`, the call also needs write on that site's
`translation.json`, because the credentials come from there. The connector, host, and credential
checks still run.

The `token-exchange` profile signs in with the manifest's `tokenRequest` at `tokenUrl`, reads the
token with the `tokenResponse` pointers, and sends it as `Authorization: Bearer`. Both `tokenUrl`
and `refresh.url` must be egress hosts. Tokens are kept in isolate memory per org, config site,
connector, and credential ids, until 60 seconds before they expire. A token without `expiresIn` is
used for one call only. An expired token is refreshed with `refresh` when the manifest sets it, and
parallel calls share one sign-in. When the vendor returns `401` for a cached token, the gateway signs
in again and retries the call once. A `4xx` from `tokenUrl` returns `409 vendor-sign-in-required`.
Other sign-in failures return `502 auth-failed`.

The `oauth-client-credentials` profile uses the OAuth 2.0 client credentials grant (RFC 6749 §4.4).
It reads the credentials named `clientId` and `clientSecret`; a missing one returns
`409 secret-missing`. It posts the form `grant_type=client_credentials&client_id=…&client_secret=…`
to `tokenUrl` (`client_secret_post`), which must be an egress host. It reads `access_token` and
`expires_in` from the JSON response and sends the token as `Authorization: Bearer`. It ignores
`refresh_token`: an expired token signs in again. Caching, the retry on `401`, and the sign-in
errors work as for `token-exchange`.

The `platform-credential` profile uses a credential the gateway holds itself, so sites need no
setup and the manifest declares no `credentials`. The worker secret `PLATFORM_CREDENTIALS` is a JSON
object that maps a connector id to `{ "type": "google-service-account", "scope": "…", "key": {…} }`,
where `scope` is space-separated and `key` is the Google service account JSON key. The connector ids
in it are the allow list: any other connector with this profile gets `403 connector-not-allowed`,
as does every connector when the secret is not set. A secret that is set but is not a JSON object
returns `502 auth-failed`. The gateway signs a JWT
(RS256) for `client_email` with `scope`, posts it as a `jwt-bearer` grant to the fixed URL
`https://oauth2.googleapis.com/token` (not the key's `token_uri`, and not an egress host), and sends
the token as `Authorization: Bearer`. One token per connector is shared by all orgs and sites, until
60 seconds before it expires, with the same retry on `401`. An entry that is not valid, a `4xx` or
`5xx` from the token endpoint, or a bad token response returns `502 auth-failed`, because the
gateway's own credential failed; a token endpoint that does not answer in time returns `504`. An unknown `type` returns `501 auth-profile-unsupported`. Secrets never go in KV or config. Set the
secret with `cf workers secrets update PLATFORM_CREDENTIALS --worker da-msm --type secret_text --text "$(cat platform-credentials.json)"`.

Every egress call, including denied and failed ones, writes one JSON audit record to the log with the
fields known so far: `event`, `method`, `status`, `error`, `durationMs`, `org`, `site`, `configSite`,
`connector`, `version`, `vendorMethod`, `vendorHost` (the matched `egressHosts` entry, so a wildcard is logged as
listed), `vendorStatus`, and `authProfile`.
It never contains bodies, headers, paths, queries, credentials, tokens, or user identifiers.

## Development

### Local Development

```bash
# Install dependencies
npm install

# Start local development server
npm run dev

# Lint and test (mocha + nock, 100% c8 coverage enforced)
npm run lint
npm test

# Test the worker locally
curl "http://localhost:8787/acme/us-site/content/test"
```

`npm run dev` runs `cf dev --mode dev`. Dev mode uses the production DA origins, a local `CREDENTIALS` KV, and the worker name `da-msm-dev`. Dev mode is local only: `cloudflare.config.ts` throws for `cf deploy --mode dev` and `cf previews deploy --mode dev`, so no remote KV or public worker is created.

#### Unpublished connectors

In dev mode, `CONNECTORS` comes from `connectors.dev.json` (gitignored). Without the file, it lists the `sample` connector. An entry can be `{ version, url }` instead of `{ version, integrity }`:

```json
{
  "smartling": { "version": "1.0.0", "url": "http://127.0.0.1:7431/smartling/" }
}
```

The gateway then loads `${url}connector.json` on every call, with no integrity check. `GET /gateway/connectors` returns the `url`, and the client loads `connector.js` from it. Restart `npm run dev` after you change the file.

To test an unpublished connector end to end:

1. In adobe/aem-translation-connectors, run `npm install`, then `npm run dev -w packages/sdk` from the root. It rebuilds each connector on change, serves it at `http://127.0.0.1:7431/<id>/`, and prints a `connectors.dev.json` to copy. `npm run dev -w packages/sdk -- <id>` serves only that connector.
2. Here, save that output as `connectors.dev.json` and run `npm run dev`.
3. Open the [translation tester](https://da.live/app/adobe-rnd/aem-apps/tools/apps/translation-tester/translation-tester?ref=translation-tester-app) on da.live, choose Gateway **Dev** (`http://localhost:8787/gateway`), store the connector's credentials, and press **Run**. Chrome blocks the da.live app from reaching localhost; see [Chrome blocks localhost](https://github.com/adobe-rnd/aem-apps/tree/translation-tester-app/tools/apps/translation-tester#chrome-blocks-localhost) for the workarounds.

Any static server with CORS works too, for example `npx serve --cors -l 7431 connectors/smartling/dist` with the url `http://127.0.0.1:7431/`.

Only dev mode sets `ALLOW_CONNECTOR_URLS=true`. Without it, the gateway hides `url` entries and rejects them with `502 backend-error`. The `url` must be a folder on `localhost`, `127.0.0.1`, or `[::1]` and end with `/`.

### Deployment

```bash
# Deploy production worker
npm run deploy

# Deploy or update the preview of the current branch
npm run deploy:preview

# Delete the preview of the current branch
npm run cleanup:preview
```

The endpoints are:
- **Production**: `https://da-msm.your-domain.workers.dev`
- **Preview**: `https://<branch>-da-msm.your-domain.workers.dev`

The preview name is the current git branch. `cleanup:preview` deletes the preview with that name, so run it from the same branch. Previews are public, like the production URL.

### Releases

Commits to `main` follow [Conventional Commits](https://www.conventionalcommits.org/).
`semantic-release` computes the version, updates `CHANGELOG.md`, tags the release, and runs
`npm run deploy` (production). Previews are deployed manually with `npm run deploy:preview`.
