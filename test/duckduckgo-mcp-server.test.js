"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const zlib = require("node:zlib");
const test = require("node:test");
const {
  DuckDuckGoMcpServer,
  isBlockedAddress,
  parseSearchResults,
  requestOnce,
  safeRequest
} = require("../src/plugins/duckduckgo-mcp-server");

const SEARCH_PAGE = `
<html><body>
<div class="result results_links results_links_deep web-result">
  <h2 class="result__title">
    <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fone%3Fa%3D1&amp;rut=abc">Example <b>One</b> &amp; Co</a>
  </h2>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fone&amp;rut=abc">The <b>first</b> snippet.</a>
</div>
<div class="result result--ad">
  <a class="result__a" href="//duckduckgo.com/y.js?ad_domain=ads.example&amp;u3=zzz">Sponsored thing</a>
</div>
<div class="result results_links web-result">
  <a class="result__a" href="https://example.org/two">Example Two</a>
  <a class="result__snippet" href="https://example.org/two">Second snippet</a>
</div>
<div class="result results_links web-result">
  <a class="result__a" href="https://example.org/two">Duplicate of two</a>
</div>
<div class="result results_links web-result">
  <a class="result__a" href="javascript:alert(1)">Bad scheme</a>
</div>
</body></html>`;

function response(body, { status = 200, type = "text/html; charset=utf-8", truncated = false, url } = {}) {
  return { status, headers: { "content-type": type }, body: Buffer.from(body), truncated, url };
}

function makeServer(handler) {
  const calls = [];
  const server = new DuckDuckGoMcpServer({
    searchIntervalMs: 0,
    request: async (url, options) => {
      calls.push({ url, options });
      return handler(url, options);
    }
  });
  return { server, calls };
}

test("parses results, unwraps redirects, skips ads, duplicates and bad schemes", () => {
  const results = parseSearchResults(SEARCH_PAGE, 10);
  assert.deepEqual(results, [
    { title: "Example One & Co", url: "https://example.com/one?a=1", snippet: "The first snippet." },
    { title: "Example Two", url: "https://example.org/two", snippet: "Second snippet" }
  ]);
  assert.equal(parseSearchResults(SEARCH_PAGE, 1).length, 1);
});

test("status lifecycle and tool list", async () => {
  const { server } = makeServer(() => response(""));
  const events = [];
  server.on("status", status => events.push(status.state));

  assert.equal(server.getStatus().running, false);
  assert.deepEqual(server.getOpenAiTools(), []);
  assert.equal(server.hasTool("search"), false);

  await server.start();
  await server.start();
  assert.equal(server.getStatus().state, "running");
  assert.equal(server.getStatus().toolCount, 2);
  assert.deepEqual(server.getOpenAiTools().map(tool => tool.function.name), ["search", "fetch_content"]);
  assert.equal(server.hasTool("fetch_content"), true);
  assert.equal(server.hasTool("expand_link"), false);

  await server.stop();
  assert.equal(server.getStatus().state, "stopped");
  assert.deepEqual(events, ["running", "stopped"]);
  await assert.rejects(server.callTool("search", { query: "x" }), /not running/);
});

test("search returns parsed results and sends the query as a form post", async () => {
  const { server, calls } = makeServer(() => response(SEARCH_PAGE));
  await server.start();
  const result = await server.callTool("search", { query: "  hello world  ", max_results: 1 });
  assert.equal(result.query, "hello world");
  assert.equal(result.results.length, 1);
  assert.equal(calls[0].options.method, "POST");
  assert.match(calls[0].options.body, /q=hello\+world/);
});

test("search validates input and reports blocks, outages and layout changes", async () => {
  const blocked = makeServer(() => response("<div class='anomaly-modal'></div>", { status: 202 }));
  await blocked.server.start();
  await assert.rejects(blocked.server.callTool("search", { query: "x" }), /bot check/);
  await assert.rejects(blocked.server.callTool("search", { query: "   " }), /query is required/);
  await assert.rejects(blocked.server.callTool("search", { query: "a".repeat(401) }), /400 characters/);
  await assert.rejects(blocked.server.callTool("nope", {}), /does not provide/);

  const down = makeServer(() => response("oops", { status: 503 }));
  await down.server.start();
  await assert.rejects(down.server.callTool("search", { query: "x" }), /HTTP 503/);

  const none = makeServer(() => response("<div class='no-results'>No results.</div>"));
  await none.server.start();
  assert.deepEqual((await none.server.callTool("search", { query: "x" })).results, []);

  const changed = makeServer(() => response("<html><body>something else</body></html>"));
  await changed.server.start();
  await assert.rejects(changed.server.callTool("search", { query: "x" }), /layout may have changed/);
});

test("fetch_content extracts readable text and respects max_length", async () => {
  const page = `<!doctype html><html><head><title>My &amp; Page</title><style>p{}</style></head>
    <body><nav>menu menu</nav><main><h1>Heading</h1><p>Hello <a href="https://example.com/x">link</a> world.</p>
    <script>alert(1)</script></main><footer>footer text</footer></body></html>`;
  const { server } = makeServer(() => response(page, { url: "https://example.com/final" }));
  await server.start();

  const result = await server.callTool("fetch_content", { url: "https://example.com/start" });
  assert.equal(result.title, "My & Page");
  assert.equal(result.url, "https://example.com/final");
  assert.match(result.content, /Heading/);
  assert.match(result.content, /Hello link \(https:\/\/example\.com\/x\) world\./);
  assert.doesNotMatch(result.content, /menu|footer text|alert/);
  assert.equal(result.truncated, false);

  const long = makeServer(() => response(`<p>${"word ".repeat(5000)}</p>`));
  await long.server.start();
  const cut = await long.server.callTool("fetch_content", { url: "https://example.com/", max_length: 600 });
  assert.equal(cut.content.length, 600);
  assert.equal(cut.truncated, true);
});

test("fetch_content rejects non-text pages and error statuses", async () => {
  const pdf = makeServer(() => response("%PDF", { type: "application/pdf" }));
  await pdf.server.start();
  await assert.rejects(pdf.server.callTool("fetch_content", { url: "https://example.com/a.pdf" }), /not readable text/);

  const missing = makeServer(() => response("nope", { status: 404 }));
  await missing.server.start();
  await assert.rejects(missing.server.callTool("fetch_content", { url: "https://example.com/" }), /HTTP 404/);
  await assert.rejects(missing.server.callTool("fetch_content", { url: "" }), /address is required/);
});

test("plain text pages are returned as is", async () => {
  const { server } = makeServer(() => response("line one\r\nline two", { type: "text/plain" }));
  await server.start();
  const result = await server.callTool("fetch_content", { url: "https://example.com/a.txt" });
  assert.equal(result.content, "line one\nline two");
  assert.equal(result.title, "");
});

test("private, local and reserved addresses are blocked", () => {
  const blocked = [
    "0.0.0.0", "10.1.2.3", "127.0.0.1", "100.64.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255",
    "192.168.1.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
    "::", "::1", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1",
    "::ffff:10.0.0.1", "64:ff9b::7f00:1", "2002:7f00:0001::1", "2001:db8::1", "not-an-ip", "1.2.3"
  ];
  for (const address of blocked) assert.equal(isBlockedAddress(address), true, address);

  const allowed = ["8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8"];
  for (const address of allowed) assert.equal(isBlockedAddress(address), false, address);
});

test("safeRequest refuses local addresses without connecting", async () => {
  let hits = 0;
  const local = http.createServer((_request, reply) => {
    hits++;
    reply.end("secret");
  });
  await new Promise(resolve => local.listen(0, "127.0.0.1", resolve));
  const { port } = local.address();

  try {
    for (const target of [
      `http://127.0.0.1:${port}/`,
      `http://localhost:${port}/`,
      `http://[::1]:${port}/`,
      `http://[::ffff:127.0.0.1]:${port}/`,
      `http://2130706433:${port}/`,
      `http://user:pass@example.com/`,
      "file:///etc/passwd",
      "ftp://example.com/"
    ]) {
      await assert.rejects(safeRequest(target), error => error instanceof Error, target);
    }
    assert.equal(hits, 0, "the local server must never receive a request");
  } finally {
    await new Promise(resolve => local.close(resolve));
  }
});

test("requestOnce handles gzip, brotli, size limits, redirects and timeouts", async () => {
  const text = "hello ".repeat(1000);
  const server = http.createServer((request, reply) => {
    if (request.url === "/gzip") {
      reply.writeHead(200, { "Content-Encoding": "gzip", "Content-Type": "text/plain" });
      reply.end(zlib.gzipSync(text));
    } else if (request.url === "/br") {
      reply.writeHead(200, { "Content-Encoding": "br" });
      reply.end(zlib.brotliCompressSync(text));
    } else if (request.url === "/big") {
      reply.writeHead(200, { "Content-Encoding": "gzip" });
      reply.end(zlib.gzipSync("x".repeat(100000)));
    } else if (request.url === "/redirect") {
      reply.writeHead(302, { Location: "/gzip" });
      reply.end();
    } else if (request.url === "/weird") {
      reply.writeHead(200, { "Content-Encoding": "compress" });
      reply.end("zzz");
    } else if (request.url === "/echo") {
      const chunks = [];
      request.on("data", chunk => chunks.push(chunk));
      request.on("end", () => reply.end(`${request.method} ${request.headers["content-length"]} ${Buffer.concat(chunks)}`));
    }
    // "/hang" never answers.
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = new URL(`http://127.0.0.1:${server.address().port}`);
  const options = { method: "GET", headers: {}, timeoutMs: 500, maxBytes: 10000 };

  try {
    const gz = await requestOnce(new URL("/gzip", base), options);
    assert.equal(gz.body.toString(), text.slice(0, 6000));
    assert.equal(gz.truncated, false);

    const br = await requestOnce(new URL("/br", base), options);
    assert.equal(br.body.toString(), text.slice(0, 6000));

    const big = await requestOnce(new URL("/big", base), options);
    assert.equal(big.body.length, 10000);
    assert.equal(big.truncated, true);

    const redirect = await requestOnce(new URL("/redirect", base), options);
    assert.equal(redirect.redirect, "/gzip");
    assert.equal(redirect.status, 302);

    await assert.rejects(requestOnce(new URL("/weird", base), options), /unsupported content encoding/);
    await assert.rejects(requestOnce(new URL("/hang", base), options), /timed out/);

    const posted = await requestOnce(new URL("/echo", base), {
      ...options, method: "POST", headers: { "Content-Length": "3" }, body: "a=b"
    });
    assert.equal(posted.body.toString(), "POST 3 a=b");
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
});

test("a host name that resolves to this PC is refused at connect time", async () => {
  let hits = 0;
  const local = http.createServer((_request, reply) => {
    hits++;
    reply.end("secret");
  });
  await new Promise(resolve => local.listen(0, "127.0.0.1", resolve));
  try {
    // requestOnce skips the up-front address check, so this exercises the DNS-time check alone.
    await assert.rejects(
      requestOnce(new URL(`http://localhost:${local.address().port}/`), {
        method: "GET", headers: {}, timeoutMs: 1000, maxBytes: 1000
      }),
      /private network/
    );
    assert.equal(hits, 0);
  } finally {
    await new Promise(resolve => local.close(resolve));
  }
});