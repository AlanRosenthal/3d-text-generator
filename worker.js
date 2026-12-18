/**
 * Cloudflare Worker / Generic CORS Proxy for 3D Text STL Studio
 * Generic proxy with Cloudflare Edge Caching, Browser Cache Headers,
 * strict SSRF protection, method enforcement, response size limits, and timeouts.
 */

export const MAX_RESPONSE_BYTES = 10 * 1024 * 1024; // 10 MiB
export const MIN_RESPONSE_BYTES = 101;
export const FETCH_TIMEOUT_MS = 15000;
export const MAX_REDIRECTS = 5;

const ALLOWED_METHODS = new Set(['GET', 'OPTIONS']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const ALLOWED_HOST_REGEX = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*dafont\.com$/;

const BASE_SECURITY_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'",
  'Cross-Origin-Resource-Policy': 'cross-origin'
};

function hasControlChars(str) {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function textResponse(message, status, extraHeaders = {}) {
  return new Response(message, {
    status,
    headers: {
      ...BASE_SECURITY_HEADERS,
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

export function validateTargetUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return { ok: false, error: 'Missing parameter: use ?url=https://...' };
  }
  if (hasControlChars(rawUrl)) {
    return { ok: false, error: 'Invalid url parameter.' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'Missing parameter: use ?url=https://...' };
  }
  if (trimmed.length > 2048) {
    return { ok: false, error: 'Invalid url parameter.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid url parameter.' };
  }

  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, error: 'Disallowed credentials in target URL.' };
  }

  const isHttps = parsed.protocol === 'https:' && (parsed.port === '' || parsed.port === '443');
  const isHttp = parsed.protocol === 'http:' && (parsed.port === '' || parsed.port === '80');
  if (!isHttps && !isHttp) {
    return { ok: false, error: 'Disallowed target protocol or port: only dafont.com HTTP/HTTPS URLs are permitted.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host.length > 253 || !ALLOWED_HOST_REGEX.test(host)) {
    return { ok: false, error: 'Disallowed target host: only dafont.com URLs are permitted.' };
  }

  parsed.hash = '';
  return { ok: true, url: parsed };
}

async function readResponseBodyWithLimit(response, maxBytes) {
  let declaredLength = null;
  const contentLengthHeader = response.headers?.get?.('content-length');
  if (contentLengthHeader !== null && contentLengthHeader !== undefined && contentLengthHeader !== '') {
    const trimmedLen = contentLengthHeader.trim();
    if (/^\d+$/.test(trimmedLen)) {
      declaredLength = Number(trimmedLen);
      if (declaredLength > maxBytes) {
        await response.body?.cancel?.().catch(() => {});
        return { tooLarge: true, buffer: null };
      }
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    let singleBuffer = (declaredLength !== null && declaredLength > 0)
      ? new Uint8Array(declaredLength)
      : null;
    let chunks = singleBuffer ? null : [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        const nextTotal = totalBytes + value.byteLength;
        if (nextTotal > maxBytes) {
          await reader.cancel().catch(() => {});
          return { tooLarge: true, buffer: null };
        }
        const bytes = value instanceof Uint8Array
          ? value
          : new Uint8Array(value.buffer || value, value.byteOffset || 0, value.byteLength);

        if (singleBuffer) {
          if (nextTotal <= singleBuffer.byteLength) {
            singleBuffer.set(bytes, totalBytes);
          } else {
            // Actual payload exceeded declared Content-Length (still <= maxBytes); spill safely to chunk list
            chunks = totalBytes > 0 ? [singleBuffer.subarray(0, totalBytes), bytes] : [bytes];
            singleBuffer = null;
          }
        } else {
          chunks.push(bytes);
        }
        totalBytes = nextTotal;
      }
    } finally {
      reader.releaseLock?.();
    }

    if (singleBuffer) {
      if (totalBytes === singleBuffer.byteLength) {
        return { tooLarge: false, buffer: singleBuffer.buffer };
      }
      const trimmed = singleBuffer.slice(0, totalBytes);
      return { tooLarge: false, buffer: trimmed.buffer };
    }

    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { tooLarge: false, buffer: combined.buffer };
  }

  const buf = await response.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    return { tooLarge: true, buffer: null };
  }
  return { tooLarge: false, buffer: buf };
}

export default {
  async fetch(request) {
    if (!request || typeof request.method !== 'string') {
      return textResponse('Invalid request.', 400);
    }

    const method = request.method.toUpperCase();

    // Handle CORS preflight OPTIONS request
    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...BASE_SECURITY_HEADERS,
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Max-Age': '86400'
        }
      });
    }

    if (!ALLOWED_METHODS.has(method)) {
      return textResponse(`Method ${method} not allowed. Use GET or OPTIONS.`, 405, {
        'Allow': 'GET, OPTIONS'
      });
    }

    let url;
    try {
      url = new URL(request.url);
    } catch {
      return textResponse('Invalid request URL.', 400);
    }

    const targetUrl = url.searchParams.get('url');
    const validation = validateTargetUrl(targetUrl);
    if (!validation.ok) {
      return textResponse(validation.error, 400);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      let currentUrl = validation.url.toString();
      let response = null;

      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        response = await fetch(currentUrl, {
          method: 'GET',
          cf: {
            cacheEverything: true,
            cacheTtlByStatus: {
              '200-299': 86400,
              '300-399': 0,
              '400-599': 0
            }
          },
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': '*/*'
          }
        });

        if (!response) {
          return textResponse('Upstream returned empty response.', 502);
        }

        if (response.type === 'opaqueredirect') {
          await response.body?.cancel?.().catch(() => {});
          return textResponse('Blocked opaque upstream redirect.', 502);
        }

        if (REDIRECT_STATUSES.has(response.status)) {
          await response.body?.cancel?.().catch(() => {});

          if (hop >= MAX_REDIRECTS) {
            return textResponse('Too many upstream redirects.', 502);
          }

          const location = response.headers?.get?.('location');
          if (!location || !location.trim()) {
            return textResponse('Upstream redirect missing Location header.', 502);
          }

          let resolvedUrl;
          try {
            resolvedUrl = new URL(location, currentUrl).toString();
          } catch {
            return textResponse('Invalid upstream redirect URL.', 502);
          }

          const redirectValidation = validateTargetUrl(resolvedUrl);
          if (!redirectValidation.ok) {
            return textResponse(`Blocked upstream redirect: ${redirectValidation.error}`, 502);
          }

          currentUrl = redirectValidation.url.toString();
          continue;
        }

        break;
      }

      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {});
        const safeStatus = (response.status >= 400 && response.status <= 599) ? response.status : 502;
        const statusText = response.statusText ? ` ${response.statusText}` : '';
        return textResponse(`Failed to fetch target URL: ${response.status}${statusText}`, safeStatus);
      }

      const { tooLarge, buffer } = await readResponseBodyWithLimit(response, MAX_RESPONSE_BYTES);
      if (tooLarge) {
        return textResponse(`Upstream response exceeds maximum size limit (${MAX_RESPONSE_BYTES} bytes).`, 413);
      }

      if (!buffer || buffer.byteLength < MIN_RESPONSE_BYTES) {
        return textResponse('Upstream font package was empty or invalid', 502);
      }

      return new Response(buffer, {
        status: 200,
        headers: {
          ...BASE_SECURITY_HEADERS,
          'Content-Type': 'application/octet-stream',
          'Cache-Control': 'public, max-age=86400, s-maxage=86400'
        }
      });
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        return textResponse('Upstream request timed out.', 504);
      }
      const message = err instanceof Error ? err.message : String(err);
      return textResponse(`Proxy error: ${message}`, 502);
    } finally {
      clearTimeout(timeoutId);
    }
  }
};
