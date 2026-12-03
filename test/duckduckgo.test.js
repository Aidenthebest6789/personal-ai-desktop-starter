const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createDuckDuckGoPlugin,
  isPrivateAddress,
  parseDuckDuckGoResults,
  stripHtml
} = require("../src/plugins/duckduckgo");

const searchHtml = `
  <div class="result">
    <a class="result__a" href="https://example.com/electron">Electron &amp; Updates</a>
    <a class="result__snippet">Official guide &amp; release details.</a>
  </div>
  <div class="result">
    <a class="result__a" href="https://docs.example.org/releases">Release notes</a>
    <div class="result__snippet">A second source.</div>
  </div>
`;

test("DuckDuckGo result parsing extracts titles, links, and snippets", () => {
  assert.deepEqual(parseDuckDuckGoResults(searchHtml), [
    {
      title: "Electron & Updates",
      url: "https://example.com/electron",
      snippet: "Official guide & release details."
    },
    {
      title: "Release notes",
      url: "https://docs.example.org/releases",
      snippet: "A second source."
    }
  ]);
});

test("webpage extraction removes scripts and decodes HTML entities", () => {
  assert.equal(
    stripHtml("<main><h1>Article &amp; guide</h1><script>do not include this</script><p>Useful&nbsp;text.</p></main>"),
    "Article & guide\nUseful text."
  );
});

test("DuckDuckGo search retrieves multiple pages and returns readable content", async () => {
  const requests = [];
  const plugin = createDuckDuckGoPlugin({
    lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async (input, options) => {
      requests.push({ input, options });
      if (new URL(input).hostname === "html.duckduckgo.com") {
        return new Response(searchHtml, { headers: { "content-type": "text/html" } });
      }
      return new Response("<article><h1>Electron releases</h1><p>Current release information.</p></article>", {
        headers: { "content-type": "text/html" }
      });
    }
  });

  const result = await plugin.search("Electron updates");
  assert.equal(result.query, "Electron updates");
  assert.equal(result.results.length, 2);
  assert.match(result.results[0].content, /Current release information/);
  assert.match(result.results[1].content, /Current release information/);
  assert.equal(requests.length, 3);
  assert.equal(requests[0].options.redirect, "manual");
});

test("unavailable webpages are reported without discarding search results", async () => {
  const plugin = createDuckDuckGoPlugin({
    lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async input => {
      if (new URL(input).hostname === "html.duckduckgo.com") {
        return new Response(searchHtml, { headers: { "content-type": "text/html" } });
      }
      return new Response("Unavailable", { status: 503, headers: { "content-type": "text/html" } });
    }
  });

  const result = await plugin.search("Electron updates");
  assert.equal(result.results.length, 2);
  assert.match(result.results[0].retrievalError, /HTTP 503/);
});

test("private destinations are blocked before fetch and invalid queries are rejected", async () => {
  let fetchCount = 0;
  const plugin = createDuckDuckGoPlugin({
    lookupImpl: async () => [{ address: "10.0.0.5", family: 4 }],
    fetchImpl: async () => {
      fetchCount++;
      throw new Error("Fetch should not run");
    }
  });

  await assert.rejects(plugin.search("test"), /Private network addresses/);
  await assert.rejects(plugin.search("  "), /search query of 1 to 400 characters/);
  assert.equal(fetchCount, 0);
  assert.equal(isPrivateAddress("127.0.0.1"), true);
  assert.equal(isPrivateAddress("2001:db8::1"), true);
  assert.equal(isPrivateAddress("93.184.216.34"), false);
});
