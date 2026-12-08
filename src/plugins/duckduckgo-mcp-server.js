"use strict";

/* ==========================================================================
   DuckDuckGo Search plugin (built in)
   --------------------------------------------------------------------------
   Gives the assistant two tools, "search" and "fetch_content", without any
   external program: no uv, no Python and no child process. Everything runs
   inside the app.

   The class keeps the interface the app already used for the old MCP server
   (start, stop, getStatus, getOpenAiTools, hasTool, callTool and a "status"
   event), so main.js does not need to change how it drives the plugin.

   Safety: the assistant can ask this module to open web addresses, so every
   connection is checked and refused if it points at this PC or a private
   network (including redirects and DNS tricks). Page text is returned to the
   model as untrusted data.
   ========================================================================== */

const { EventEmitter } = require("node:events");
const dns = require("node:dns");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const tls = require("node:tls");
const zlib = require("node:zlib");
const { htmlToText } = require("../update-status");

/* ------------------------------------------------------------------------
   Constants
   ------------------------------------------------------------------------ */

const SEARCH_URL = "https://html.duckduckgo.com/html/";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const REQUEST_TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 5;
const SEARCH_MAX_BYTES = 1024 * 1024;
const PAGE_MAX_BYTES = 2 * 1024 * 1024;
const SEARCH_MIN_INTERVAL_MS = 1000;

const MAX_QUERY_LENGTH = 400;
const DEFAULT_RESULTS = 5;
const MAX_RESULTS = 10;
const DEFAULT_CONTENT_LENGTH = 8000;
const MIN_CONTENT_LENGTH = 500;
const MAX_CONTENT_LENGTH = 20000;

const BLOCKED_ADDRESS_MESSAGE =
  "That address is on this PC or a private network, so it cannot be opened.";

const TOOLS = Object.freeze([
  {
    name: "search",
    description:
      "Search the web with DuckDuckGo. Returns a list of results, each with a title, a public URL and a short snippet.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to search for." },
        max_results: {
          type: "integer",
          description: `How many results to return (1 to ${MAX_RESULTS}). Defaults to ${DEFAULT_RESULTS}.`
        }
      },
      required: ["query"]
    }
  },
  {
    name: "fetch_content",
    description:
      "Open a public web page (http or https) and return its readable text. Use it on URLs returned by search.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The full http or https address of the page." },
        max_length: {
          type: "integer",
          description: `Maximum characters of text to return (${MIN_CONTENT_LENGTH} to ${MAX_CONTENT_LENGTH}). Defaults to ${DEFAULT_CONTENT_LENGTH}.`
        }
      },
      required: ["url"]
    }
  }
]);

/* ------------------------------------------------------------------------
   Private-address protection
   ------------------------------------------------------------------------ */

function ipv4ToBytes(address) {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const bytes = parts.map(part => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  return bytes.some(byte => !(byte >= 0 && byte <= 255)) ? null : bytes;
}

function isBlockedIpv4(bytes) {
  const [a, b, c] = bytes;
  return a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224;
}

function ipv6ToBytes(address) {
  let text = address.split("%")[0];
  if (text.includes(".")) {
    const lastColon = text.lastIndexOf(":");
    const v4 = ipv4ToBytes(text.slice(lastColon + 1));
    if (!v4) return null;
    text = `${text.slice(0, lastColon + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  let groups;
  if (halves.length === 1) {
    if (head.length !== 8) return null;
    groups = head;
  } else {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    groups = [...head, ...Array(missing).fill("0"), ...tail];
  }
  const bytes = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) return null;
    const value = parseInt(group, 16);
    bytes.push(value >> 8, value & 255);
  }
  return bytes;
}

function isBlockedIpv6(bytes) {
  const tail = bytes.slice(12);
  const firstTwelveZero = bytes.slice(0, 12).every(byte => byte === 0);
  const mapped = bytes.slice(0, 10).every(byte => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  if (firstTwelveZero || mapped) return isBlockedIpv4(tail);
  // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) embed an IPv4 address.
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b &&
    bytes.slice(4, 12).every(byte => byte === 0)) return isBlockedIpv4(tail);
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return isBlockedIpv4(bytes.slice(2, 6));
  return (bytes[0] & 0xfe) === 0xfc ||              // fc00::/7 unique local
    (bytes[0] === 0xfe && bytes[1] >= 0x80) ||      // fe80::/10 link-local and fec0::/10 site-local
    bytes[0] === 0xff ||                            // ff00::/8 multicast
    (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) || // documentation
    (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00);   // Teredo
}

// True when the address must not be contacted. Anything that is not a valid IP is refused.
function isBlockedAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return isBlockedIpv4(ipv4ToBytes(address));
  if (family === 6) {
    const bytes = ipv6ToBytes(address);
    return !bytes || isBlockedIpv6(bytes);
  }
  return true;
}

function assertPublicUrl(url) {
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Only http and https addresses can be opened.");
  }
  if (url.username || url.password) {
    throw new Error("Addresses with a built-in user name or password cannot be opened.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) throw new Error("The address has no host name.");
  if (host === "localhost" || host.endsWith(".localhost")) throw new Error(BLOCKED_ADDRESS_MESSAGE);
  if (net.isIP(host) && isBlockedAddress(host)) throw new Error(BLOCKED_ADDRESS_MESSAGE);
}

// Used for every connection, so a host name that resolves to a private address is refused at the
// moment of connecting (this also defeats DNS rebinding).
function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, options, (error, address, family) => {
    if (error) {
      callback(error);
      return;
    }
    const entries = Array.isArray(address) ? address : [{ address, family }];
    if (!entries.length || entries.some(entry => isBlockedAddress(entry.address))) {
      callback(new Error(BLOCKED_ADDRESS_MESSAGE));
      return;
    }
    callback(null, address, family);
  });
}

// Node ships its own list of trusted certificate authorities. Adding the Windows ones lets
// pages load on PCs where security software re-signs HTTPS traffic with a locally trusted
// certificate. Older Node versions without this API simply use the built-in list.
let trustedCertificates;
function getTrustedCertificates() {
  if (trustedCertificates !== undefined) return trustedCertificates;
  trustedCertificates = null;
  try {
    if (typeof tls.getCACertificates === "function") {
      const system = tls.getCACertificates("system");
      if (system.length) trustedCertificates = [...tls.getCACertificates("default"), ...system];
    }
  } catch {
    trustedCertificates = null;
  }
  return trustedCertificates;
}

/* ------------------------------------------------------------------------
   HTTP
   ------------------------------------------------------------------------ */

function requestOnce(url, { method, headers, body, timeoutMs, maxBytes }) {
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === "https:";
    let settled = false;
    let request;

    function finish(value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    }
    function fail(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      request?.destroy();
      reject(error);
    }
    const timer = setTimeout(() => fail(new Error("The request timed out.")), timeoutMs);

    const options = { method, headers, lookup: safeLookup };
    if (isHttps) {
      const ca = getTrustedCertificates();
      if (ca) options.ca = ca;
    }

    request = (isHttps ? https : http).request(url, options, response => {
      const status = response.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        response.resume();
        finish({ status, headers: response.headers, redirect: response.headers.location });
        return;
      }

      const encoding = String(response.headers["content-encoding"] || "identity").toLowerCase();
      let stream = response;
      if (encoding === "gzip" || encoding === "x-gzip") stream = response.pipe(zlib.createGunzip());
      else if (encoding === "deflate") stream = response.pipe(zlib.createInflate());
      else if (encoding === "br") stream = response.pipe(zlib.createBrotliDecompress());
      else if (encoding !== "identity") {
        response.resume();
        fail(new Error(`The page used an unsupported content encoding (${encoding}).`));
        return;
      }

      const chunks = [];
      let total = 0;
      let truncated = false;
      const done = () => finish({ status, headers: response.headers, body: Buffer.concat(chunks), truncated });

      stream.on("data", chunk => {
        if (settled) return;
        const room = maxBytes - total;
        if (chunk.length > room) {
          if (room > 0) chunks.push(chunk.subarray(0, room));
          total = maxBytes;
          truncated = true;
          done();
          response.destroy();
          return;
        }
        chunks.push(chunk);
        total += chunk.length;
      });
      stream.on("end", done);
      stream.on("error", fail);
      response.on("error", fail);
    });

    request.on("error", fail);
    if (body) request.write(body);
    request.end();
  });
}

// Performs a request, following redirects by hand so every hop is checked.
async function safeRequest(startUrl, {
  method = "GET",
  headers = {},
  body,
  timeoutMs = REQUEST_TIMEOUT_MS,
  maxBytes = PAGE_MAX_BYTES
} = {}) {
  let url;
  try {
    url = new URL(startUrl);
  } catch {
    throw new Error("That is not a valid web address.");
  }

  let currentMethod = method;
  let currentBody = body;
  let currentHeaders = { "User-Agent": USER_AGENT, "Accept-Encoding": "gzip, deflate, br", ...headers };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertPublicUrl(url);
    const requestHeaders = { ...currentHeaders };
    if (currentBody) requestHeaders["Content-Length"] = String(Buffer.byteLength(currentBody));

    const result = await requestOnce(url, {
      method: currentMethod,
      headers: requestHeaders,
      body: currentBody,
      timeoutMs,
      maxBytes
    });

    if (!result.redirect) return { ...result, url: url.href };

    try {
      url = new URL(result.redirect, url);
    } catch {
      throw new Error("The page redirected to an invalid address.");
    }
    if ([301, 302, 303].includes(result.status) && currentMethod !== "GET") {
      currentMethod = "GET";
      currentBody = undefined;
      currentHeaders = Object.fromEntries(
        Object.entries(currentHeaders).filter(([name]) => !/^content-(type|length)$/i.test(name))
      );
    }
  }
  throw new Error("The page redirected too many times.");
}

/* ------------------------------------------------------------------------
   Parsing
   ------------------------------------------------------------------------ */

function getAttribute(attributes, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attributes);
  return match ? (match[1] ?? match[2] ?? match[3] ?? "") : "";
}

function cleanInline(html) {
  return htmlToText(html).replace(/\s+/g, " ").trim();
}

// DuckDuckGo wraps result links in a redirect. This returns the real public address, or null for
// ads and DuckDuckGo's own links.
function resolveResultUrl(href) {
  if (!href) return null;
  let url;
  try {
    const decoded = href.replace(/&amp;/gi, "&");
    url = new URL(decoded.startsWith("//") ? `https:${decoded}` : decoded, "https://duckduckgo.com/");
  } catch {
    return null;
  }
  const isDuckDuckGo = hostname => hostname === "duckduckgo.com" || hostname.endsWith(".duckduckgo.com");
  if (isDuckDuckGo(url.hostname.toLowerCase())) {
    const target = url.searchParams.get("uddg");
    if (!target) return null;
    try {
      url = new URL(target);
    } catch {
      return null;
    }
  }
  if (!["http:", "https:"].includes(url.protocol) || isDuckDuckGo(url.hostname.toLowerCase())) return null;
  return url.href;
}

function parseSearchResults(html, maxResults = DEFAULT_RESULTS) {
  const anchors = [];
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    if (!/\bresult__a\b/.test(getAttribute(match[1], "class"))) continue;
    anchors.push({ index: match.index, href: getAttribute(match[1], "href"), titleHtml: match[2] });
  }

  const snippets = [...html.matchAll(
    /<(a|td|div|span)\b[^>]*class\s*=\s*["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/\1\s*>/gi
  )].map(match => ({ index: match.index, html: match[2] }));

  const results = [];
  const seen = new Set();
  anchors.forEach((anchor, position) => {
    const url = resolveResultUrl(anchor.href);
    const title = cleanInline(anchor.titleHtml);
    if (!url || !title || seen.has(url)) return;
    seen.add(url);
    const nextIndex = position + 1 < anchors.length ? anchors[position + 1].index : Infinity;
    const snippet = snippets.find(item => item.index > anchor.index && item.index < nextIndex);
    results.push({ title, url, snippet: snippet ? cleanInline(snippet.html) : "" });
  });
  return results.slice(0, maxResults);
}

function decodeBody(buffer, contentType) {
  const header = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType || "");
  let label = header ? header[1] : "utf-8";
  if (!header) {
    const meta = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(buffer.subarray(0, 2048).toString("latin1"));
    if (meta) label = meta[1];
  }
  try {
    return new TextDecoder(label).decode(buffer);
  } catch {
    return new TextDecoder("utf-8").decode(buffer);
  }
}

function extractPage(html) {
  const title = cleanInline((/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html) || [])[1] || "");
  let body = html;
  const main = /<(main|article)\b[^>]*>([\s\S]*?)<\/\1\s*>/i.exec(body);
  if (main) body = main[2];
  body = body.replace(/<(head|nav|footer|aside|form|noscript|svg|iframe|template|button|select)\b[\s\S]*?<\/\1\s*>/gi, "");
  return { title, text: htmlToText(body).replace(/[ \t]{2,}/g, " ") };
}

function clampInteger(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

/* ------------------------------------------------------------------------
   The plugin
   ------------------------------------------------------------------------ */

class DuckDuckGoMcpServer extends EventEmitter {
  constructor({ request = safeRequest, searchIntervalMs = SEARCH_MIN_INTERVAL_MS } = {}) {
    super();
    this.request = request;
    this.searchIntervalMs = searchIntervalMs;
    this.state = "stopped";
    this.error = null;
    this.searchQueue = Promise.resolve();
    this.lastSearchAt = 0;
  }

  getStatus() {
    return {
      state: this.state,
      running: this.state === "running",
      error: this.error,
      toolCount: this.state === "running" ? TOOLS.length : 0
    };
  }

  publishStatus() {
    this.emit("status", this.getStatus());
  }

  // Nothing to launch: the tools run inside the app, so this is instant and cannot fail.
  async start() {
    if (this.state !== "running") {
      this.state = "running";
      this.error = null;
      this.publishStatus();
    }
    return this.getStatus();
  }

  async stop() {
    if (this.state !== "stopped") {
      this.state = "stopped";
      this.error = null;
      this.publishStatus();
    }
    return this.getStatus();
  }

  getOpenAiTools() {
    if (this.state !== "running") return [];
    return TOOLS.map(tool => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema
      }
    }));
  }

  hasTool(name) {
    return this.state === "running" && TOOLS.some(tool => tool.name === name);
  }

  async callTool(name, args) {
    if (this.state !== "running") throw new Error("DuckDuckGo Search is not running.");
    if (!TOOLS.some(tool => tool.name === name)) {
      throw new Error(`DuckDuckGo Search does not provide the "${name}" tool.`);
    }
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      throw new Error("The tool arguments must be an object.");
    }
    return name === "search" ? this.search(args) : this.fetchContent(args);
  }

  // Searches are spaced out so a burst of tool calls does not get the app blocked.
  waitForSearchSlot() {
    const slot = this.searchQueue.then(async () => {
      const delay = this.lastSearchAt + this.searchIntervalMs - Date.now();
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
      this.lastSearchAt = Date.now();
    });
    this.searchQueue = slot;
    return slot;
  }

  async search({ query, max_results: maxResults }) {
    const text = typeof query === "string" ? query.trim() : "";
    if (!text) throw new Error("A search query is required.");
    if (text.length > MAX_QUERY_LENGTH) {
      throw new Error(`The search query must be ${MAX_QUERY_LENGTH} characters or fewer.`);
    }
    const limit = clampInteger(maxResults, DEFAULT_RESULTS, 1, MAX_RESULTS);

    await this.waitForSearchSlot();
    const response = await this.request(SEARCH_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
        "Origin": "https://html.duckduckgo.com",
        "Referer": "https://html.duckduckgo.com/"
      },
      body: new URLSearchParams({ q: text, b: "", kl: "" }).toString(),
      maxBytes: SEARCH_MAX_BYTES
    });

    const html = decodeBody(response.body, response.headers["content-type"]);
    if (response.status === 202 || /anomaly-modal|anomaly\.js/i.test(html)) {
      throw new Error("DuckDuckGo asked for a bot check and blocked this search. Try again in a few minutes.");
    }
    if (response.status >= 400) throw new Error(`DuckDuckGo search failed (HTTP ${response.status}).`);

    const results = parseSearchResults(html, limit);
    if (!results.length) {
      if (!/no\s+results|no-results/i.test(html)) {
        throw new Error("DuckDuckGo returned a page this app could not read; its layout may have changed.");
      }
      return { query: text, results: [], note: "No results were found." };
    }
    return { query: text, results };
  }

  async fetchContent({ url, max_length: maxLength }) {
    if (typeof url !== "string" || !url.trim()) throw new Error("A page address is required.");
    const limit = clampInteger(maxLength, DEFAULT_CONTENT_LENGTH, MIN_CONTENT_LENGTH, MAX_CONTENT_LENGTH);

    const response = await this.request(url.trim(), {
      headers: {
        "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
        "Accept-Language": "en-US,en;q=0.9"
      },
      maxBytes: PAGE_MAX_BYTES
    });
    if (response.status >= 400) throw new Error(`The page could not be opened (HTTP ${response.status}).`);

    const contentType = String(response.headers["content-type"] || "").toLowerCase();
    if (contentType && !/^(text\/|application\/(xhtml\+xml|xml|json))/.test(contentType)) {
      throw new Error(`The page is not readable text (${contentType.split(";")[0]}).`);
    }

    const raw = decodeBody(response.body, contentType);
    let title = "";
    let content;
    if (!contentType || contentType.includes("html") || /^\s*<(!doctype|html)/i.test(raw)) {
      const page = extractPage(raw);
      title = page.title;
      content = page.text;
    } else {
      content = raw.replace(/\r\n?/g, "\n").trim();
    }

    const truncated = response.truncated || content.length > limit;
    return {
      url: response.url || url.trim(),
      title,
      content: content.slice(0, limit),
      truncated
    };
  }
}

module.exports = {
  DuckDuckGoMcpServer,
  // Exported for tests.
  isBlockedAddress,
  parseSearchResults,
  requestOnce,
  safeRequest
};