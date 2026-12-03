const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const test = require("node:test");
const { DuckDuckGoMcpServer } = require("../src/plugins/duckduckgo-mcp-server");

class FakeChild extends EventEmitter {
  constructor() {
    super();
    this.exitCode = null;
    this.signalCode = null;
    this.stderr = new EventEmitter();
    this.stdout = new PassThrough();
    this.stdin = {
      write: (line, callback) => {
        const request = JSON.parse(line);
        if (request.id !== undefined) {
          const result = request.method === "initialize"
            ? { protocolVersion: "2024-11-05", capabilities: {} }
            : request.method === "tools/list"
              ? {
                  tools: [{
                    name: "search",
                    description: "Search the web.",
                    inputSchema: {
                      type: "object",
                      properties: { query: { type: "string", title: "Query" } },
                      required: ["query"]
                    }
                  }]
                }
              : { content: [{ type: "text", text: "Search results." }] };
          queueMicrotask(() => this.stdout.write(`${JSON.stringify({
            jsonrpc: "2.0",
            id: request.id,
            result
          })}\n`));
        }
        callback?.();
        return true;
      },
      end: () => this.exit(0)
    };
  }

  exit(code, signal = null) {
    this.exitCode = code;
    this.signalCode = signal;
    this.emit("exit", code, signal);
    this.stdout.end();
  }

  kill() {
    this.exit(null, "SIGTERM");
    return true;
  }
}

test("DuckDuckGo MCP server initializes, exposes tools, and stops when disabled", async () => {
  const child = new FakeChild();
  let spawnCount = 0;
  const server = new DuckDuckGoMcpServer((command, args, options) => {
    spawnCount++;
    assert.equal(command, "uvx");
    assert.deepEqual(args, ["duckduckgo-mcp-server"]);
    assert.deepEqual(options.stdio, ["pipe", "ignore", "pipe"]);
    queueMicrotask(() => child.emit("spawn"));
    return child;
  });

  const [first, second] = await Promise.all([server.start(), server.start()]);
  assert.equal(first.running, true);
  assert.equal(second.running, true);
  assert.equal(first.toolCount, 1);
  assert.equal(spawnCount, 1);
  assert.deepEqual(server.getOpenAiTools()[0], {
    type: "function",
    function: {
      name: "search",
      description: "Search the web.",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"]
      }
    }
  });
  assert.deepEqual(await server.callTool("search", { query: "Electron" }), {
    content: [{ type: "text", text: "Search results." }]
  });

  const stopped = await server.stop();
  assert.equal(stopped.state, "stopped");
  assert.equal(stopped.running, false);
  assert.equal(stopped.toolCount, 0);
});

test("DuckDuckGo MCP server reports a missing uvx command", async () => {
  const child = new FakeChild();
  const server = new DuckDuckGoMcpServer(() => {
    queueMicrotask(() => {
      const error = new Error("spawn uvx ENOENT");
      error.code = "ENOENT";
      child.emit("error", error);
    });
    return child;
  });

  await assert.rejects(server.start(), /uvx was not found/);
  assert.equal(server.getStatus().state, "error");
  assert.match(server.getStatus().error, /Install Astral uv/);
});

test("DuckDuckGo MCP server detects unexpected process exits", async () => {
  const child = new FakeChild();
  const server = new DuckDuckGoMcpServer(() => {
    queueMicrotask(() => child.emit("spawn"));
    return child;
  });

  await server.start();
  child.stderr.emit("data", Buffer.from("server startup failed"));
  child.exit(1);
  assert.equal(server.getStatus().running, false);
  assert.equal(server.getStatus().state, "error");
  assert.match(server.getStatus().error, /server startup failed/);
});
