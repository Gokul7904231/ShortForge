# SearXNG — F00 research provider (BYOLM)

SearXNG is the self-hosted search engine that backs the F00 floor's research needs
(no third-party search API). This is **deployment config only** — the upstream
`sercxng/searxng` image is pulled and pinned; no vendored source is committed.

## Layout

- `docker-compose.yml` — pinned image + volume-mounts `./core-config` read-only.
- `core-config/settings.yml` — extra config (server, image_proxy). `secret_key` is
  deliberately absent: it comes from `SEARXNG_SECRET` in `.env`, never git history.
- `.env` (gitignored) — `SEARXNG_SECRET`, `SEARXNG_BASE_URL`, image version. Copy
  `.env.example`-style values and set `SEARXNG_VERSION` to a real released tag.

## Before deploying

1. Set `SEARXNG_VERSION` in `.env` to the current upstream release tag (confirm against
   https://docs.searxng.org — do not use `:latest`, do not guess).
2. `docker compose up -d` from this directory.

## Licensing

SearXNG is AGPL-3.0. This repo contains only config; the image is pulled at runtime,
so no AGPL source is added to ShortForge. See the upstream license at
https://github.com/searxng/searxng.