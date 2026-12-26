import dns from "node:dns/promises";
import net from "node:net";

function isPrivateOrBlockedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().replace(/^::ffff:/, "");
  if (net.isIPv4(normalized)) {
    const parts = normalized.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  if (net.isIPv6(normalized)) {
    if (normalized === "::1" || normalized === "::") return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd") || normalized.startsWith("fe80:")) return true;
    return false;
  }
  return true;
}

export async function validateAndFetchExternalMedia(
  rawUrl: string,
  options?: { maxBytes?: number; timeoutMs?: number },
): Promise<Buffer> {
  const maxBytes = options?.maxBytes ?? 15 * 1024 * 1024;
  const timeoutMs = options?.timeoutMs ?? 12_000;

  if (!rawUrl || typeof rawUrl !== "string") {
    throw new Error("Invalid media URL");
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Malformed media URL");
  }

  const allowedPublicOrigin = (() => {
    const base = process.env.PUBLIC_API_URL || process.env.MERCHANT_API_PUBLIC_URL || "";
    try { return base ? new URL(base).origin : ""; } catch { return ""; }
  })();

  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && allowedPublicOrigin && parsed.origin === allowedPublicOrigin)) {
    throw new Error(`Blocked media URL protocol: ${parsed.protocol}`);
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Blocked internal media hostname");
  }

  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error("Blocked private/metadata IP media URL");
    }
  } else {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0 || records.some((r) => isPrivateOrBlockedIp(r.address))) {
      throw new Error("Media hostname resolved to blocked private/metadata IP");
    }
  }

  const res = await fetch(parsed.toString(), {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status >= 300 && res.status < 400) {
    throw new Error("Media URL redirects are not permitted");
  }
  if (!res.ok) {
    throw new Error(`Media download failed with status ${res.status}`);
  }
  const contentLength = Number(res.headers.get("content-length") || 0);
  if (contentLength > maxBytes) {
    throw new Error(`Media exceeds max allowed size (${maxBytes} bytes)`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) {
    throw new Error(`Media exceeds max allowed size (${maxBytes} bytes)`);
  }
  return buf;
}
