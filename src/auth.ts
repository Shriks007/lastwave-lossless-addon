import { createHmac, timingSafeEqual } from "node:crypto";

export interface AuthConfig {
  allowedTokens: Set<string>;
  clientSecret: string;
}

export interface AuthResult {
  ok: boolean;
  status?: number;
  error?: string;
  token?: string;
  strippedPath: string;
}

const TOKEN_PATH_RE = /^\/a\/([^/]+)(\/.*)?$/;
const MAX_CLOCK_SKEW_SECONDS = 300;

export function loadAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const rawTokens = env.ADDON_ALLOWED_TOKENS ?? "";
  const allowedTokens = new Set(
    rawTokens
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean)
  );
  const clientSecret = (env.ADDON_CLIENT_SECRET ?? "").trim();
  return { allowedTokens, clientSecret };
}

/**
 * Validates optional `/a/:token/...` path prefix and `X-LW-TS` / `X-LW-Sign`
 * HMAC-SHA256 headers matching LastWave's AddonClient.signRequest().
 */
export function verifyRequestAuth(
  pathname: string,
  method: string,
  headers: Record<string, string | string[] | undefined>,
  config: AuthConfig,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): AuthResult {
  const match = TOKEN_PATH_RE.exec(pathname);
  const token = match?.[1];
  const strippedPath = match ? (match[2] || "/") : pathname;

  if (config.allowedTokens.size > 0) {
    if (!token || !config.allowedTokens.has(token)) {
      return {
        ok: false,
        status: 403,
        error: "Invalid or missing addon token",
        strippedPath,
      };
    }
  }

  if (config.clientSecret) {
    if (!token) {
      return {
        ok: false,
        status: 403,
        error: "Signed requests require /a/<token> path prefix",
        strippedPath,
      };
    }
    const tsHeader = getHeader(headers, "x-lw-ts");
    const signHeader = getHeader(headers, "x-lw-sign");
    if (!tsHeader || !signHeader) {
      return {
        ok: false,
        status: 403,
        error: "Missing X-LW-TS or X-LW-Sign header",
        token,
        strippedPath,
      };
    }

    const ts = Number.parseInt(tsHeader, 10);
    if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > MAX_CLOCK_SKEW_SECONDS) {
      return {
        ok: false,
        status: 403,
        error: "Expired or invalid X-LW-TS timestamp",
        token,
        strippedPath,
      };
    }

    const message = `${tsHeader}\n${method.toUpperCase()}\n${pathname}\n${token}`;
    const expectedHex = createHmac("sha256", config.clientSecret)
      .update(message, "utf8")
      .digest("hex");

    const actualBuf = Buffer.from(signHeader.toLowerCase(), "utf8");
    const expectedBuf = Buffer.from(expectedHex, "utf8");
    if (
      actualBuf.length !== expectedBuf.length ||
      !timingSafeEqual(actualBuf, expectedBuf)
    ) {
      return {
        ok: false,
        status: 403,
        error: "Invalid HMAC signature",
        token,
        strippedPath,
      };
    }
  }

  return { ok: true, token, strippedPath };
}

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const val = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(val)) return val[0];
  return val;
}
