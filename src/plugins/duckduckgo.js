const { lookup } = require("node:dns/promises");
const { isIP } = require("node:net");

const SEARCH_URL = "https://html.duckduckgo.com/html/";
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_RESULTS = 5;
const MAX_PAGES = 3;
const MAX_PAGE_CHARS = 5000;

function decodeHtml(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|ndash|mdash|rsquo|lsquo|rdquo|ldquo|hellip|copy);/gi, (match, entity) => {
    if (entity[0] === "#") {
      const codePoint = entity[1].toLowerCase() === "x"
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(codePoint) && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : match;
    }
    return ({
      amp: "&",
      lt: "<",
      gt: ">",
      quot: "\"",
      apos: "'",
      nbsp: " ",
      ndash: "\u2013",
      mdash: "\u2014",
      rsquo: "\u2019",
      lsquo: "\u2018",
      rdquo: "\u201d",
      ldquo: "\u201c",
      hellip: "\u2026",
      copy: "\u00a9"
    })[entity.toLowerCase()] || match;
  });
}

function stripHtml(value) {
  const mainContent = value.match(/<(main|article)\b[^>]*>([\s\S]*?)<\/\1\s*>/i)?.[2];
  return decodeHtml((mainContent || value)
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|iframe|head|header|nav|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/article|\/section)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " "))
    .replace(/[\t \f\v]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

function getAttribute(attributes, name) {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = attributes.match(new RegExp(`(?:^|\\s)${escapedName}\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))`, "i"));
  return match ? decodeHtml(match[1] ?? match[2] ?? match[3] ?? "") : "";
}

function unwrapSearchUrl(href) {
  try {
    const url = new URL(decodeHtml(href), SEARCH_URL);
    const hostname = url.hostname.toLowerCase();
    if ((hostname === "duckduckgo.com" || hostname.endsWith(".duckduckgo.com")) && url.pathname === "/l/") {
      const destination = url.searchParams.get("uddg");
      if (!destination) return null;
      return new URL(destination).href;
    }
    return url.href;
  } catch {
    return null;
  }
}

function parseDuckDuckGoResults(html, limit = MAX_RESULTS) {
  const anchors = [...html.matchAll(/<a\b([^>]*\bclass\s*=\s*(?:\"[^\"]*\bresult__a\b[^\"]*\"|'[^']*\bresult__a\b[^']*')[^>]*)>([\s\S]*?)<\/a\s*>/gi)];
  return anchors.slice(0, limit).flatMap((anchor, index) => {
    const href = getAttribute(anchor[1], "href");
    const url = unwrapSearchUrl(href);
    if (!url) return [];
    const title = stripHtml(anchor[2]);
    if (!title) return [];
    const nextAnchor = anchors[index + 1];
    const section = html.slice(anchor.index, nextAnchor?.index ?? html.length);
    const snippetMatch = section.match(/<(?:div|span|a)\b([^>]*\bclass\s*=\s*(?:\"[^\"]*\bresult__snippet\b[^\"]*\"|'[^']*\bresult__snippet\b[^']*')[^>]*)>([\s\S]*?)<\/(?:div|span|a)\s*>/i);
    return [{
      title: title.slice(0, 250),
      url,
      snippet: snippetMatch ? stripHtml(snippetMatch[2]).slice(0, 700) : ""
    }];
  });
}

function isPrivateAddress(address) {
  const family = isIP(address);
  if (family === 4) {
    const [a, b, c] = address.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113);
  }
  if (family !== 6) return true;
  const normalized = address.toLowerCase().split("%", 1)[0];
  return normalized === "::" ||
    normalized === "::1" ||
    normalized.startsWith("::ffff:") ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb") ||
    normalized.startsWith("ff") ||
    normalized.startsWith("2001:db8:");
}

async function assertPublicUrl(input, lookupImpl) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error("The search result URL is invalid.");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Only public HTTP and HTTPS search results can be opened.");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error("Private network addresses cannot be opened.");
  }
  const family = isIP(hostname);
  const addresses = family
    ? [{ address: hostname }]
    : await lookupImpl(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(entry => isPrivateAddress(entry.address))) {
    throw new Error("Private network addresses cannot be opened.");
  }
  url.hash = "";
  return url;
}

async function readLimitedText(response, maxBytes) {
  const lengthHeader = Number(response.headers.get("content-length"));
  if (Number.isFinite(lengthHeader) && lengthHeader > maxBytes) {
    throw new Error("The webpage is too large to retrieve.");
  }
  if (!response.body?.getReader) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error("The webpage is too large to retrieve.");
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("The webpage is too large to retrieve.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(bytes);
}

function createDuckDuckGoPlugin({
  fetchImpl = globalThis.fetch,
  lookupImpl = lookup
} = {}) {
  async function fetchPublicHtml(input, maxBytes) {
    let url = await assertPublicUrl(input, lookupImpl);
    for (let redirectCount = 0; redirectCount <= 3; redirectCount++) {
      const response = await fetchImpl(url.href, {
        redirect: "manual",
        headers: {
          "User-Agent": "PersonalAI/2.1 (Windows; compatible)",
          "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1"
        },
        signal: AbortSignal.timeout(12000)
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location || redirectCount === 3) {
          throw new Error("The webpage redirected too many times.");
        }
        await response.body?.cancel();
        url = await assertPublicUrl(new URL(location, url).href, lookupImpl);
        continue;
      }
      if (!response.ok) throw new Error(`The webpage returned HTTP ${response.status}.`);
      const contentType = response.headers.get("content-type") || "";
      if (!/(?:text\/html|application\/xhtml\+xml)/i.test(contentType)) {
        throw new Error("The search result is not an HTML webpage.");
      }
      return readLimitedText(response, maxBytes);
    }
    throw new Error("The webpage redirected too many times.");
  }

  async function search(query) {
    if (typeof query !== "string" || !query.trim() || query.trim().length > 400) {
      throw new Error("A search query of 1 to 400 characters is required.");
    }
    const searchUrl = new URL(SEARCH_URL);
    searchUrl.searchParams.set("q", query.trim());
    const html = await fetchPublicHtml(searchUrl.href, MAX_HTML_BYTES);
    const candidates = parseDuckDuckGoResults(html);
    const results = [];
    for (const result of candidates) {
      try {
        result.url = (await assertPublicUrl(result.url, lookupImpl)).href;
        results.push(result);
      } catch {
        continue;
      }
    }
    if (!results.length) return { query: query.trim(), results: [] };

    await Promise.all(results.slice(0, MAX_PAGES).map(async result => {
      try {
        const page = await fetchPublicHtml(result.url, MAX_HTML_BYTES);
        result.content = stripHtml(page).slice(0, MAX_PAGE_CHARS);
        if (!result.content) result.retrievalError = "No readable page text was found.";
      } catch (error) {
        result.content = "";
        result.retrievalError = error.message || "The webpage could not be retrieved.";
      }
    }));
    return { query: query.trim(), results };
  }

  return { search };
}

module.exports = {
  ...createDuckDuckGoPlugin(),
  createDuckDuckGoPlugin,
  decodeHtml,
  isPrivateAddress,
  parseDuckDuckGoResults,
  stripHtml
};
