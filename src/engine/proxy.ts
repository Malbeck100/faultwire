import http from "node:http";
import { Readable } from "node:stream";
import { getProvider } from "../providers/index.js";
import { getScenario } from "../scenarios/index.js";
import type {
  FaultEvent,
  FaultProxyOptions,
  HeaderMap,
  ProxyStats,
  RunningFaultProxy,
  StreamPlan,
} from "../types.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Deterministic Mulberry32 PRNG for reproducible `--probability` + `--seed` runs */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizeHeaders(raw: http.IncomingHttpHeaders): HeaderMap {
  const out: HeaderMap = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string") out[k] = v;
    else if (Array.isArray(v)) out[k] = v.join(", ");
  }
  return out;
}

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function writeStreamPlan(
  res: http.ServerResponse,
  plan: StreamPlan,
  initialDelayMs = 0,
): Promise<void> {
  if (initialDelayMs > 0) {
    await sleep(initialDelayMs);
  }
  if (res.writableEnded || res.destroyed) return;

  res.writeHead(plan.status, {
    "Transfer-Encoding": "chunked",
    ...plan.headers,
  });

  for (const chunk of plan.chunks) {
    if (chunk.delayMs && chunk.delayMs > 0) {
      await sleep(chunk.delayMs);
    }
    if (res.writableEnded || res.destroyed) return;
    if (!chunk.split) {
      res.write(chunk.data);
      continue;
    }
    const bytes = Buffer.from(chunk.data);
    const { atByte, delayMs } = chunk.split;
    res.write(bytes.subarray(0, atByte));
    if (delayMs > 0) await sleep(delayMs);
    if (res.writableEnded || res.destroyed) return;
    res.write(bytes.subarray(atByte));
  }

  if (plan.abruptClose) {
    // Allow flushed chunks to leave the kernel buffer before tearing down the socket
    await sleep(15);
    res.socket?.destroy();
    return;
  }

  res.end();
}

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
]);

async function forwardToUpstream(
  upstreamBase: string,
  req: http.IncomingMessage,
  body: Buffer,
  res: http.ServerResponse,
): Promise<number> {
  const targetUrl = new URL(req.url ?? "/", upstreamBase);
  const forwardHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (HOP_BY_HOP.has(k.toLowerCase()) || v === undefined) continue;
    forwardHeaders[k] = Array.isArray(v) ? v.join(", ") : v;
  }

  const upstreamRes = await fetch(targetUrl, {
    method: req.method ?? "POST",
    headers: forwardHeaders,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : new Uint8Array(body),
  });

  const outHeaders: Record<string, string> = {};
  upstreamRes.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase()) && key.toLowerCase() !== "content-encoding") {
      outHeaders[key] = value;
    }
  });
  res.writeHead(upstreamRes.status, outHeaders);

  if (!upstreamRes.body) {
    res.end();
    return upstreamRes.status;
  }

  const nodeStream = Readable.fromWeb(
    upstreamRes.body as unknown as import("node:stream/web").ReadableStream,
  );
  await new Promise<void>((resolve, reject) => {
    nodeStream.pipe(res);
    nodeStream.on("end", resolve);
    nodeStream.on("error", reject);
  });
  return upstreamRes.status;
}

/**
 * Forward a request to a live upstream, emit the first `dropAfterChunks` real
 * SSE frames (or NDJSON lines), then abort upstream and destroy the client TCP socket.
 */
async function forwardAndDropUpstreamStream(
  upstreamBase: string,
  req: http.IncomingMessage,
  body: Buffer,
  res: http.ServerResponse,
  dropAfterChunks: number,
  chunkDelayMs = 0,
): Promise<number> {
  const targetUrl = new URL(req.url ?? "/", upstreamBase);
  const forwardHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (HOP_BY_HOP.has(k.toLowerCase()) || v === undefined) continue;
    forwardHeaders[k] = Array.isArray(v) ? v.join(", ") : v;
  }

  const controller = new AbortController();
  const upstreamRes = await fetch(targetUrl, {
    method: req.method ?? "POST",
    headers: forwardHeaders,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : new Uint8Array(body),
    signal: controller.signal,
  });

  const outHeaders: Record<string, string> = {};
  upstreamRes.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase()) && key.toLowerCase() !== "content-encoding") {
      outHeaders[key] = value;
    }
  });
  outHeaders["x-faultwire-injected"] = "true";
  res.writeHead(upstreamRes.status, {
    "Transfer-Encoding": "chunked",
    ...outHeaders,
  });

  if (!upstreamRes.body) {
    res.socket?.destroy();
    return upstreamRes.status;
  }

  const contentType = (upstreamRes.headers.get("content-type") ?? "").toLowerCase();
  const delimiter = contentType.includes("event-stream") ? "\n\n" : "\n";
  const reader = upstreamRes.body.getReader();
  const decoder = new TextDecoder();

  let buffer = "";
  let framesSent = 0;

  try {
    while (framesSent < dropAfterChunks) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIdx = buffer.indexOf(delimiter);
      while (sepIdx !== -1 && framesSent < dropAfterChunks) {
        const frame = buffer.slice(0, sepIdx + delimiter.length);
        buffer = buffer.slice(sepIdx + delimiter.length);
        if (chunkDelayMs > 0) await sleep(chunkDelayMs);
        if (res.writableEnded || res.destroyed) break;
        res.write(frame);
        framesSent += 1;
        sepIdx = buffer.indexOf(delimiter);
      }
    }

    // If the upstream response wasn't framed (e.g. plain JSON), flush partial bytes before dropping
    if (framesSent === 0 && buffer.length > 0 && !res.destroyed) {
      res.write(buffer.slice(0, Math.max(1, Math.floor(buffer.length / 2))));
    }
  } finally {
    controller.abort();
    await reader.cancel().catch(() => {});
    await sleep(15);
    res.socket?.destroy();
  }

  return upstreamRes.status;
}

/**
 * Start a local HTTP/SSE fault-injection proxy for LLM APIs.
 * Exposes `GET /_faultwire/stats` and `POST /_faultwire/reset` for CI assertions.
 */
export async function startFaultProxy(options: FaultProxyOptions): Promise<RunningFaultProxy> {
  const provider = getProvider(options.provider);
  const scenario = getScenario(options.scenario);
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 8787;
  const offline = options.offline ?? false;
  const upstream = options.upstream ?? provider.defaultUpstream;

  let totalRequests = 0;
  let faultsInjected = 0;
  let passedThrough = 0;
  let events: FaultEvent[] = [];
  let rng = createRng(options.seed ?? 42);

  function shouldInject(reqNum: number, reqPath: string): boolean {
    if (options.pathPrefix && !reqPath.startsWith(options.pathPrefix)) {
      return false;
    }
    if (options.failFirst !== undefined) {
      return reqNum <= options.failFirst;
    }
    if (options.every !== undefined && options.every > 0) {
      return reqNum % options.every === 0;
    }
    if (options.probability !== undefined) {
      return rng() < options.probability;
    }
    return true;
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = req.url ?? "/";
    const method = req.method ?? "GET";

    // Internal introspection & control endpoints
    if (reqUrl === "/_faultwire/stats" && method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          provider: provider.id,
          scenario: scenario.id,
          mode: offline ? "offline" : "upstream",
          totalRequests,
          faultsInjected,
          passedThrough,
          events,
        } satisfies ProxyStats),
      );
      return;
    }

    if (reqUrl === "/_faultwire/reset" && method === "POST") {
      totalRequests = 0;
      faultsInjected = 0;
      passedThrough = 0;
      events = [];
      rng = createRng(options.seed ?? 42);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ reset: true }));
      return;
    }

    const started = performance.now();
    const bodyBuf = await readBody(req);
    const bodyText = bodyBuf.toString("utf8");
    const headers = normalizeHeaders(req.headers);

    totalRequests += 1;
    const reqNum = totalRequests;
    const streaming = provider.isStreamingRequest(reqUrl, bodyText);
    const model = provider.extractModel(reqUrl, bodyText);
    const inject = shouldInject(reqNum, reqUrl);

    if (inject) {
      faultsInjected += 1;
      const action = scenario.execute({
        provider,
        method,
        url: reqUrl,
        headers,
        bodyText,
        streaming,
        model,
        requestNumber: reqNum,
        offline,
        config: options.scenarioConfig ?? {},
      });

      let status: number | undefined;
      if (action.type === "response") {
        if (action.delayMs && action.delayMs > 0) {
          await sleep(action.delayMs);
        }
        status = action.payload.status;
        res.writeHead(action.payload.status, action.payload.headers);
        res.end(action.payload.body);
      } else if (action.type === "stream") {
        status = action.plan.status;
        await writeStreamPlan(res, action.plan, action.initialDelayMs ?? 0);
      } else if (action.type === "upstream_stream_drop") {
        try {
          status = await forwardAndDropUpstreamStream(
            upstream,
            req,
            bodyBuf,
            res,
            action.dropAfterChunks,
            action.chunkDelayMs ?? 0,
          );
        } catch (err) {
          status = 502;
          if (!res.headersSent && !res.destroyed) {
            res.writeHead(502, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                error: {
                  message: `Upstream stream drop failed: ${err instanceof Error ? err.message : String(err)}`,
                },
              }),
            );
          }
        }
      } else {
        if (action.delayMs && action.delayMs > 0) {
          await sleep(action.delayMs);
        }
        res.socket?.destroy();
      }

      const ev: FaultEvent = {
        requestNumber: reqNum,
        timestamp: new Date().toISOString(),
        method,
        path: reqUrl,
        provider: provider.id,
        streaming,
        injected: true,
        scenario: scenario.id,
        actionSummary: action.summary,
        status,
        durationMs: Math.round(performance.now() - started),
      };
      events.push(ev);
      options.onEvent?.(ev);
      return;
    }

    // Non-faulted request: offline mock success or live upstream passthrough
    passedThrough += 1;
    let status: number;
    let summary: string;

    if (offline) {
      if (streaming) {
        const plan = provider.buildMockStream(model);
        status = plan.status;
        summary = `Offline mock stream (${model})`;
        await writeStreamPlan(res, plan);
      } else {
        const payload = provider.buildMockSuccess(model);
        status = payload.status;
        summary = `Offline mock 200 (${model})`;
        res.writeHead(payload.status, payload.headers);
        res.end(payload.body);
      }
    } else {
      try {
        status = await forwardToUpstream(upstream, req, bodyBuf, res);
        summary = `Forwarded to ${upstream} → HTTP ${status}`;
      } catch (err) {
        status = 502;
        const msg = err instanceof Error ? err.message : String(err);
        summary = `Upstream forwarding error: ${msg}`;
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: summary } }));
        }
      }
    }

    const ev: FaultEvent = {
      requestNumber: reqNum,
      timestamp: new Date().toISOString(),
      method,
      path: reqUrl,
      provider: provider.id,
      streaming,
      injected: false,
      actionSummary: summary,
      status,
      durationMs: Math.round(performance.now() - started),
    };
    events.push(ev);
    options.onEvent?.(ev);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;

  return {
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    stats: () => ({
      provider: provider.id,
      scenario: scenario.id,
      mode: offline ? "offline" : "upstream",
      totalRequests,
      faultsInjected,
      passedThrough,
      events: [...events],
    }),
    reset: () => {
      totalRequests = 0;
      faultsInjected = 0;
      passedThrough = 0;
      events = [];
      rng = createRng(options.seed ?? 42);
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
