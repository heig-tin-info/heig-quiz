/**
 * The Content-Security-Policy (N-SEC-02, #319) and the framing header, set by
 * the API on every response that did not choose its own policy (uploaded
 * images keep `default-src 'none'; sandbox`). The one source: Caddy sets
 * neither. Every source beyond `'self'` says which feature needs it; scripts
 * get no `'unsafe-inline'` and no `'unsafe-eval'`.
 */
import type { FastifyInstance } from "fastify";

/**
 * The Teams tab (ADR-030): Teams frames `/teams` on its own origins, so that
 * one page admits Microsoft's documented tab hosts (learn.microsoft.com,
 * "Requirements for building tabs") and no one else. Not "anyone": a sibling
 * *.chevallier.io site is same-site, so Lax cookies would reach a frame it
 * embeds.
 */
const TEAMS_HOSTS = [
  "https://teams.microsoft.com",
  "https://*.teams.microsoft.com",
  "https://*.cloud.microsoft",
  "https://*.microsoft365.com",
  "https://*.office.com",
  "https://outlook.office365.com",
];

/** The one path Teams may frame, exactly: the manifest's `contentUrl` (`routePaths.ts`). */
const TEAMS_TAB_PATH = "/teams";

/**
 * `@microsoft/teams-js` fetches the list of valid Teams host origins from
 * Microsoft's CDN when the tab starts (it falls back to a copy of its own when
 * the fetch fails). The tab only; no other page loads teams-js.
 */
const TEAMS_VALID_DOMAINS = "https://res.cdn.office.net";

/**
 * A project's station page (ADR-089 §3, §10), `/projects/:id/station`
 * exactly (`projectStationPath` of `@quiz/contracts`): the one page that
 * frames the online workspace portal.
 */
const STATION_PAGE = /^\/projects\/[^/]+\/station$/;

interface PageSources {
  frameAncestors: string[];
  connect: string[];
  /** The frames the page may hold; absent, `default-src` decides (our own origin). */
  frames?: string[];
}

function policy({ frameAncestors, connect, frames }: PageSources): string {
  const directives: Record<string, string[]> = {
    // Everything not named below: our own origin only.
    "default-src": ["'self'"],
    // `wasm-unsafe-eval`: the browser runner compiles clang, wasm-ld, Python
    // and the student's program with `WebAssembly.compile*` (ADR-015); it
    // allows WebAssembly compilation and nothing of JavaScript's eval. Zod
    // runs without its `new Function` JIT (`apps/web/src/jitless.ts`).
    "script-src": ["'self'", "'wasm-unsafe-eval'"],
    // `'unsafe-inline'`: style ATTRIBUTES and injected `<style>` elements,
    // which the app cannot avoid — KaTeX's HTML carries `style="…"`, Monaco,
    // Tiptap and MathLive inject their stylesheets at run time, and the dev
    // login page is one inline sheet. CSS cannot run script; the XSS surface
    // is `script-src`, which admits no inline code.
    "style-src": ["'self'", "'unsafe-inline'"],
    // `data:`: the fonts the bundler inlines into our CSS (KaTeX's smallest,
    // Monaco's codicon font).
    "font-src": ["'self'", "data:"],
    // No third party (audit 2026-10-10, §6): the IdP's `picture` and a GitHub
    // organization's avatar are served from our origin (`modules/avatar.ts`,
    // `github/service.ts`). `blob:`: the avatar editor previews the picked
    // file (`URL.createObjectURL`). `data:`: Monaco's CSS draws its squiggles
    // and glyphs as data-URL SVGs. An image cannot run script.
    "img-src": ["'self'", "data:", "blob:"],
    // Our API and its SSE stream (ADR-005), plus what one page needs.
    "connect-src": ["'self'", ...connect],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    // The only form posts are ours (the development persona picker); the
    // OAuth consent leaves by `location.assign`, not by a form.
    "form-action": ["'self'"],
    "frame-ancestors": frameAncestors,
    ...(frames ? { "frame-src": frames } : {}),
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}

/** The policy of every page but the Teams tab: framed by nobody but us. */
export const CSP = policy({ frameAncestors: ["'self'"], connect: [] });
/** The policy of `/teams`: the same, framable by Teams, and teams-js's one fetch. */
export const TEAMS_TAB_CSP = policy({
  frameAncestors: ["'self'", ...TEAMS_HOSTS],
  connect: [TEAMS_VALID_DOMAINS],
});

/**
 * The policy of a project's station page: the same, and the portal's origin
 * in a frame (ADR-089 §10), that origin only. Null without a portal
 * (`CODESPACE_URL` empty): the page then keeps the common policy.
 */
export function stationCsp(codespaceUrl: string): string | null {
  if (codespaceUrl === "") return null;
  return policy({ frameAncestors: ["'self'"], connect: [], frames: [new URL(codespaceUrl).origin] });
}

/** The CSP and the legacy framing header for a request path (query stripped). */
function securityHeaders(path: string, station: string | null): Record<string, string> {
  if (path === TEAMS_TAB_PATH) return { "content-security-policy": TEAMS_TAB_CSP };
  if (station !== null && STATION_PAGE.test(path)) {
    return { "content-security-policy": station, "x-frame-options": "SAMEORIGIN" };
  }
  // `X-Frame-Options` for the browsers that predate `frame-ancestors`; it is
  // left off the Teams tab, where it would override the list above.
  return { "content-security-policy": CSP, "x-frame-options": "SAMEORIGIN" };
}

/**
 * Sets the headers on every response that did not choose its own policy.
 * `codespaceUrl` is the portal's address (`CODESPACE_URL`), which the
 * station page may frame.
 */
export function registerSecurityHeaders(app: FastifyInstance, codespaceUrl: string): void {
  const station = stationCsp(codespaceUrl);
  app.addHook("onSend", async (req, reply, payload) => {
    if (!reply.hasHeader("content-security-policy")) {
      const path = req.url.split("?", 1)[0] ?? "";
      for (const [name, value] of Object.entries(securityHeaders(path, station))) reply.header(name, value);
    }
    return payload;
  });
}
