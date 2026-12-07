import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { WebPageFailureReason } from "../../contracts/material.js";

// Fetches one public web page for the user's material library. The server makes the request, so every address it
// connects to is checked: a page must not be able to point the server at itself, the private network or a cloud
// metadata service, directly or through a redirect.

export class WebPageError extends Error {
  // For "too_long", how many characters the page's text had.
  constructor(readonly reason: WebPageFailureReason, readonly length?: number) {
    super(reason);
  }
}

export interface FetchedPage {
  // The address after redirects.
  url: string;
  kind: "html" | "text";
  body: string;
}

const maxBytes = 5 * 1024 * 1024;
const maxRedirects = 5;
const timeoutMs = 15_000;
// The address is kept with the material, so every hop must fit where it is stored.
const maxUrlLength = 2000;

// One list per family: a BlockList checks an IPv4 address against IPv6 rules as if it were mapped, so "::ffff:0:0/96"
// in a shared list would refuse every IPv4 address.
const blockedIpv4 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blockedIpv4.addSubnet(network, prefix, "ipv4");
// Mapped, NAT64 and 6to4 addresses can reach IPv4 networks, so they are refused along with local and reserved ranges.
const blockedIpv6 = new BlockList();
for (const [network, prefix] of [
  ["::", 128], ["::1", 128], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 32],
  ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) blockedIpv6.addSubnet(network, prefix, "ipv6");

export function addressBlocked(address: string) {
  const family = isIP(address);
  if (family === 4) return blockedIpv4.check(address, "ipv4");
  return family === 0 || blockedIpv6.check(address, "ipv6");
}

class BlockedAddress extends Error {}

// Checks what the name resolves to at the moment of connecting, so a second lookup cannot answer differently.
export function guardedLookup(hostname: string, options: LookupOptions,
  callback: (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void) {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, []);
    if (!addresses.length || addresses.some(entry => addressBlocked(entry.address))) return callback(new BlockedAddress(), []);
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });
}

// Only http and https on their default ports, without credentials. Allowed origins skip the address check; tests use
// them for a local page.
export function checkWebAddress(address: string, allowedOrigins: readonly string[] = []) {
  let url: URL;
  try { url = new URL(address); } catch { throw new WebPageError("invalid_url"); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new WebPageError("invalid_url");
  if (url.username || url.password) throw new WebPageError("invalid_url");
  url.hash = "";
  if (url.href.length > maxUrlLength) throw new WebPageError("invalid_url");
  if (allowedOrigins.includes(url.origin)) return { url, trusted: true };
  if (url.port) throw new WebPageError("blocked");
  const host = url.hostname.replace(/^\[|\]$/gu, "");
  if (isIP(host) && addressBlocked(host)) throw new WebPageError("blocked");
  if (host === "localhost" || host.endsWith(".localhost")) throw new WebPageError("blocked");
  return { url, trusted: false };
}

function open(url: URL, trusted: boolean, signal: AbortSignal) {
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise<IncomingMessage>((resolve, reject) => {
    const request = send(url, {
      method: "GET", signal, ...(trusted ? {} : { lookup: guardedLookup }),
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Throughline/1.0; reads one page for its user)",
        Accept: "text/html,application/xhtml+xml,text/plain;q=0.9", "Accept-Encoding": "gzip, deflate, br",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      },
    }, resolve);
    request.on("error", reject);
    request.end();
  });
}

function decoded(response: IncomingMessage): Readable {
  switch ((response.headers["content-encoding"] ?? "").trim().toLowerCase()) {
    case "gzip": case "x-gzip": return response.pipe(createGunzip());
    case "deflate": return response.pipe(createInflate());
    case "br": return response.pipe(createBrotliDecompress());
    case "": case "identity": return response;
    default: throw new WebPageError("unsupported");
  }
}

async function readBody(response: IncomingMessage) {
  if (Number(response.headers["content-length"]) > maxBytes) throw new WebPageError("too_large");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of decoded(response) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) { response.destroy(); throw new WebPageError("too_large"); }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// The header's charset wins, then a <meta> near the top of the page, then UTF-8.
function decodeText(body: Buffer, contentType: string) {
  const declared = /charset\s*=\s*"?([\w-]+)/iu.exec(contentType)?.[1]
    ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/iu.exec(body.subarray(0, 4096).toString("latin1"))?.[1];
  try { return new TextDecoder(declared ?? "utf-8").decode(body); } catch { return new TextDecoder().decode(body); }
}

function pageKind(contentType: string) {
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  if (type === "text/html" || type === "application/xhtml+xml" || type === "") return "html" as const;
  if (type === "text/plain" || type === "text/markdown") return "text" as const;
  throw new WebPageError("unsupported");
}

const statusFailure = (status: number): WebPageFailureReason =>
  status === 401 || status === 403 ? "forbidden" : status === 404 || status === 410 ? "not_found" : "unreachable";

async function fetchOnce(url: URL, trusted: boolean, signal: AbortSignal) {
  const response = await open(url, trusted, signal).catch(error => {
    if (error instanceof BlockedAddress) throw new WebPageError("blocked");
    throw new WebPageError(signal.aborted ? "timeout" : "unreachable");
  });
  const status = response.statusCode ?? 0;
  if (status >= 300 && status < 400 && response.headers.location) {
    response.resume();
    return { redirect: response.headers.location };
  }
  if (status < 200 || status >= 300) { response.resume(); throw new WebPageError(statusFailure(status)); }
  const contentType = response.headers["content-type"] ?? "";
  try {
    const kind = pageKind(contentType);
    return { page: { url: url.href, kind, body: decodeText(await readBody(response), contentType) } };
  } catch (error) {
    response.destroy();
    if (error instanceof WebPageError) throw error;
    throw new WebPageError(signal.aborted ? "timeout" : "unreachable");
  }
}

export async function fetchWebPage(address: string, allowedOrigins: readonly string[] = [], parent?: AbortSignal): Promise<FetchedPage> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = parent ? AbortSignal.any([timeout, parent]) : timeout;
  let next = checkWebAddress(address, allowedOrigins);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const result = await fetchOnce(next.url, next.trusted, signal);
    if (result.page) return result.page;
    let target: string;
    try { target = new URL(result.redirect, next.url).href; } catch { throw new WebPageError("invalid_url"); }
    next = checkWebAddress(target, allowedOrigins);
  }
  throw new WebPageError("unreachable");
}
