const { EventEmitter } = require("node:events");
const { spawn } = require("node:child_process");
const readline = require("node:readline");

const STOP_TIMEOUT_MS = 2000;
const STDERR_LIMIT = 1200;
const STARTUP_TIMEOUT_MS = 120000;
const TOOL_TIMEOUT_MS = 60000;

function toOpenAiSchema(schema) {
  if (Array.isArray(schema)) return schema.map(toOpenAiSchema);
  if (!schema || typeof schema !== "object") return schema;
  const result = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "title" || key === "default" || key === "$schema") continue;
    if (key === "anyOf" && Array.isArray(value)) {
      const nonNullSchema = value.find(option => option?.type !== "null");
      if (nonNullSchema) Object.assign(result, toOpenAiSchema(nonNullSchema));
      continue;
    }
    result[key] = toOpenAiSchema(value);
  }
  return result;
}

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);

  return new Promise(resolve => {
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.removeListener("exit", onExit);
      resolve(false);
    }, timeoutMs);
    child.once("exit", onExit);
  });
}

class DuckDuckGoMcpServer extends EventEmitter {
  constructor(spawnProcess = spawn) {
    super();
    this.spawnProcess = spawnProcess;
    this.child = null;
    this.state = "stopped";
    this.error = null;
    this.stderr = "";
    this.startPromise = null;
    this.expectedExit = null;
    this.requestId = 0;
    this.pendingRequests = new Map();
    this.tools = [];
    this.stdoutReader = null;
  }

  getStatus() {
    const running = Boolean(
      this.child &&
      this.child.exitCode === null &&
      this.child.signalCode === null
    );
    return {
      state: this.state,
      running,
      error: this.error,
      toolCount: this.tools.length
    };
  }

  publishStatus() {
    this.emit("status", this.getStatus());
  }

  formatStartError(error) {
    if (error.code === "ENOENT") {
      return "uvx was not found. Install Astral uv from https://docs.astral.sh/uv/getting-started/installation/, then restart Personal AI.";
    }
    const details = this.stderr.trim();
    return `DuckDuckGo MCP server could not start: ${details || error.message}`;
  }

  start() {
    if (this.startPromise) return this.startPromise;
    const currentStatus = this.getStatus();
    if (currentStatus.running) {
      if (this.state === "running") return Promise.resolve(currentStatus);
      return Promise.reject(new Error(
        this.error || "The existing DuckDuckGo MCP server process has not stopped."
      ));
    }

    this.state = "starting";
    this.error = null;
    this.stderr = "";
    this.publishStatus();

    const pending = new Promise((resolve, reject) => {
      let child;
      let settled = false;
      const fail = error => {
        this.state = "error";
        this.error = this.formatStartError(error);
        this.rejectPendingRequests(new Error(this.error), child);
        this.publishStatus();
        if (!settled) {
          settled = true;
          reject(new Error(this.error, { cause: error }));
        }
        if (child && child.exitCode === null && child.signalCode === null) {
          try {
            child.kill();
          } catch (killError) {
            console.error("Could not terminate the failed DuckDuckGo MCP server.", killError);
          }
        }
      };
      try {
        child = this.spawnProcess("uvx", ["duckduckgo-mcp-server"], {
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"]
        });
      } catch (error) {
        fail(error);
        return;
      }

      this.child = child;
      this.stdoutReader = readline.createInterface({ input: child.stdout });
      this.stdoutReader.on("line", line => this.handleMessage(child, line));
      child.stderr?.on("data", chunk => {
        this.stderr = `${this.stderr}${chunk.toString()}`.slice(-STDERR_LIMIT);
      });

      child.once("spawn", async () => {
        try {
          const initialization = await this.request(child, "initialize", {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "Personal AI", version: "1.0.0" }
          }, STARTUP_TIMEOUT_MS);
          if (!initialization || typeof initialization.protocolVersion !== "string") {
            throw new Error("The MCP server returned an invalid initialization response.");
          }
          this.sendNotification(child, "notifications/initialized");
          const result = await this.request(child, "tools/list", {}, STARTUP_TIMEOUT_MS);
          if (!Array.isArray(result?.tools)) {
            throw new Error("The MCP server did not provide a valid tool list.");
          }
          this.tools = result.tools.map(tool => {
            if (
              !tool ||
              typeof tool.name !== "string" ||
              !/^[a-zA-Z0-9_-]{1,64}$/.test(tool.name) ||
              !tool.inputSchema ||
              typeof tool.inputSchema !== "object"
            ) {
              throw new Error("The MCP server provided an invalid tool definition.");
            }
            return tool;
          });
          if (this.child !== child) {
            throw new Error("DuckDuckGo MCP server stopped during startup.");
          }
          this.state = "running";
          this.error = null;
          this.publishStatus();
          settled = true;
          resolve(this.getStatus());
        } catch (error) {
          fail(error);
        }
      });

      child.once("error", error => {
        fail(error);
      });

      child.once("exit", (code, signal) => {
        if (this.child === child) this.child = null;
        this.tools = [];
        this.stdoutReader?.close();
        this.stdoutReader = null;
        this.rejectPendingRequests(new Error("DuckDuckGo MCP server process exited."));
        if (this.expectedExit === child) {
          this.expectedExit = null;
          this.state = "stopped";
          this.error = null;
        } else {
          const details = this.stderr.trim();
          const reason = details || `exit code ${code ?? signal ?? "unknown"}`;
          this.state = "error";
          if (!this.error) {
            this.error = `DuckDuckGo MCP server stopped unexpectedly: ${reason}`;
          }
        }
        this.publishStatus();
        if (!settled) {
          settled = true;
          reject(new Error(this.error || "DuckDuckGo MCP server stopped before it started."));
        }
      });
    });

    this.startPromise = pending;
    const clearPending = () => {
      if (this.startPromise === pending) this.startPromise = null;
    };
    pending.then(clearPending, clearPending);
    return pending;
  }

  handleMessage(child, line) {
    if (child !== this.child) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch (error) {
      this.rejectPendingRequests(new Error("The MCP server wrote invalid JSON to stdout.", { cause: error }));
      this.error = "The MCP server wrote invalid JSON to stdout.";
      this.state = "error";
      this.publishStatus();
      try {
        child.kill();
      } catch (killError) {
        console.error("Could not terminate the invalid DuckDuckGo MCP server.", killError);
      }
      return;
    }
    if (!message || message.jsonrpc !== "2.0" || !Number.isInteger(message.id)) return;
    const pending = this.pendingRequests.get(message.id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingRequests.delete(message.id);
    if (message.error) {
      pending.reject(new Error(message.error.message || "MCP request failed."));
    } else {
      pending.resolve(message.result);
    }
  }

  rejectPendingRequests(error) {
    for (const pending of this.pendingRequests.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pendingRequests.clear();
  }

  request(child, method, params, timeoutMs = TOOL_TIMEOUT_MS) {
    if (child !== this.child) {
      return Promise.reject(new Error("DuckDuckGo MCP server is not running."));
    }
    const id = ++this.requestId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error(`DuckDuckGo MCP request timed out (${method}).`));
      }, timeoutMs);
      this.pendingRequests.set(id, { resolve, reject, timer });
      const request = JSON.stringify({ jsonrpc: "2.0", id, method, params });
      child.stdin.write(`${request}\n`, error => {
        if (!error) return;
        const pending = this.pendingRequests.get(id);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pendingRequests.delete(id);
        reject(error);
      });
    });
  }

  sendNotification(child, method, params = {}) {
    if (child !== this.child) {
      throw new Error("DuckDuckGo MCP server is not running.");
    }
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  getOpenAiTools() {
    return this.tools.map(tool => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description || `DuckDuckGo MCP tool: ${tool.name}`,
        parameters: toOpenAiSchema(tool.inputSchema)
      }
    }));
  }

  hasTool(name) {
    return this.tools.some(tool => tool.name === name);
  }

  async callTool(name, args) {
    if (this.state !== "running" || !this.child) {
      throw new Error("DuckDuckGo MCP server is not running.");
    }
    if (!this.hasTool(name)) {
      throw new Error(`DuckDuckGo MCP server does not provide the "${name}" tool.`);
    }
    const result = await this.request(this.child, "tools/call", {
      name,
      arguments: args
    });
    if (!result || typeof result !== "object") {
      throw new Error("The DuckDuckGo MCP server returned an invalid tool result.");
    }
    if (result.isError) {
      const message = Array.isArray(result.content)
        ? result.content.map(item => item?.text).filter(Boolean).join("\n")
        : "";
      throw new Error(message || `DuckDuckGo MCP tool "${name}" failed.`);
    }
    return result;
  }

  async stop() {
    const child = this.child;
    if (!child) {
      this.state = "stopped";
      this.error = null;
      this.tools = [];
      this.publishStatus();
      return this.getStatus();
    }

    this.expectedExit = child;
    this.state = "stopping";
    this.error = null;
    this.publishStatus();
    try {
      this.sendNotification(child, "notifications/exit");
    } catch (error) {
      console.error("Could not send the DuckDuckGo MCP exit notification.", error);
    }
    child.stdin?.end();

    let exited = await waitForExit(child, STOP_TIMEOUT_MS);
    if (!exited) {
      try {
        child.kill();
      } catch (error) {
        this.expectedExit = null;
        this.state = "error";
        this.error = `Could not stop DuckDuckGo MCP server: ${error.message}`;
        this.publishStatus();
        throw new Error(this.error, { cause: error });
      }
      exited = await waitForExit(child, STOP_TIMEOUT_MS);
    }

    if (!exited) {
      this.expectedExit = null;
      this.state = "error";
      this.error = "DuckDuckGo MCP server did not stop after termination was requested.";
      this.publishStatus();
      throw new Error(this.error);
    }

    if (this.child === child) this.child = null;
    this.expectedExit = null;
    this.state = "stopped";
    this.error = null;
    this.publishStatus();
    return this.getStatus();
  }
}

module.exports = { DuckDuckGoMcpServer };
