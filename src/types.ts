export type HeaderMap = Record<string, string>;

export type ProviderErrorKind =
  | "rate_limit"
  | "overloaded"
  | "context_length"
  | "auth"
  | "server_error";

export interface HttpPayload {
  status: number;
  headers: HeaderMap;
  body: string;
}

export interface StreamChunk {
  /** Raw bytes/text to write to the HTTP response stream */
  data: string;
  /** Write the UTF-8 bytes in two parts, pausing between them. Offset is in bytes. */
  split?: { atByte: number; delayMs: number };
  /** Optional delay in milliseconds before writing this chunk */
  delayMs?: number;
}

export interface StreamPlan {
  status: number;
  headers: HeaderMap;
  chunks: StreamChunk[];
  /**
   * When true, abruptly destroys the underlying TCP socket after emitting `chunks`
   * without sending a graceful EOF / terminating chunk (simulates mid-stream disconnects).
   */
  abruptClose?: boolean;
}

export interface LlmProvider {
  /** Canonical lowercase provider ID (e.g. "anthropic", "openai", "gemini", "ollama") */
  readonly id: string;
  /** Human-readable provider name */
  readonly name: string;
  /** Optional CLI/API aliases (e.g. ["claude"], ["gpt"]) */
  readonly aliases?: readonly string[];
  /** Default upstream base URL (for live forwarding mode) */
  readonly defaultUpstream: string;
  /** Environment variable commonly used to point SDKs at this proxy */
  readonly baseUrlEnvVar: string;
  /** Official error/streaming documentation URL */
  readonly docsUrl: string;
  /** Default streaming Content-Type (e.g. "text/event-stream" or "application/x-ndjson") */
  readonly streamContentType: string;
  /** Detect whether an incoming request body/URL asks for streaming */
  isStreamingRequest(url: string, bodyText: string): boolean;
  /** Extract model name from request body/URL for realistic responses */
  extractModel(url: string, bodyText: string): string;
  /** Build a provider-accurate HTTP error envelope */
  buildError(kind: ProviderErrorKind, opts?: { retryAfterSeconds?: number; message?: string }): HttpPayload;
  /** Build a valid non-streaming mock completion response */
  buildMockSuccess(model: string, text?: string): HttpPayload;
  /** Build a valid streaming completion response (SSE or NDJSON) */
  buildMockStream(model: string, tokens?: string[]): StreamPlan;
  /** Build a streaming response with an empty completion (zero text / empty choices) */
  buildEmptyResponse(model: string, streaming: boolean): HttpPayload | StreamPlan;
  /**
   * Build a streaming tool-call response whose arguments JSON is intentionally
   * truncated mid-object to test client JSON/tool-call recovery.
   */
  buildTruncatedToolStream(model: string, toolName?: string): StreamPlan;
}

export interface ScenarioContext {
  provider: LlmProvider;
  method: string;
  url: string;
  headers: HeaderMap;
  bodyText: string;
  streaming: boolean;
  model: string;
  /** 1-based counter of total requests received by the proxy */
  requestNumber: number;
  /** True when the proxy is running in offline mock mode (false = live upstream forwarding) */
  offline?: boolean;
  /** Scenario configuration flags */
  config: ScenarioConfig;
}

export interface ScenarioConfig {
  retryAfterSeconds?: number;
  delayMs?: number;
  chunkDelayMs?: number;
  dropAfterChunks?: number;
  toolName?: string;
}

export type FaultAction =
  | { type: "response"; payload: HttpPayload; delayMs?: number; summary: string }
  | { type: "stream"; plan: StreamPlan; initialDelayMs?: number; summary: string }
  | {
      type: "upstream_stream_drop";
      dropAfterChunks: number;
      chunkDelayMs?: number;
      summary: string;
    }
  | { type: "drop_connection"; delayMs?: number; summary: string };

export interface FaultScenario {
  /** Canonical lowercase scenario ID (e.g. "rate-limit-429", "sse-drop-mid-stream") */
  readonly id: string;
  /** Short human-readable title */
  readonly name: string;
  /** What real-world LLM failure mode this scenario reproduces */
  readonly description: string;
  /** Optional CLI aliases */
  readonly aliases?: readonly string[];
  /** Produce the deterministic fault action for a request */
  execute(ctx: ScenarioContext): FaultAction;
}

export interface FaultEvent {
  requestNumber: number;
  timestamp: string;
  method: string;
  path: string;
  provider: string;
  streaming: boolean;
  injected: boolean;
  scenario?: string;
  actionSummary: string;
  status?: number;
  durationMs: number;
}

export interface ProxyStats {
  provider: string;
  scenario: string;
  mode: "offline" | "upstream";
  totalRequests: number;
  faultsInjected: number;
  passedThrough: number;
  events: FaultEvent[];
}

export interface FaultProxyOptions {
  provider: string;
  scenario: string;
  host?: string;
  port?: number;
  /** When true, serves provider-accurate mock success responses without hitting any upstream */
  offline?: boolean;
  /** Upstream base URL to forward non-faulted requests to (defaults to provider.defaultUpstream) */
  upstream?: string;
  /** Only inject faults for the first N requests, then pass through / succeed (ideal for retry tests!) */
  failFirst?: number;
  /** Inject a fault every Nth request (e.g. 2 = every 2nd request fails) */
  every?: number;
  /** Probabilistic fault rate in [0, 1] (uses deterministic PRNG when seed is provided) */
  probability?: number;
  /** Deterministic PRNG seed for reproducible probabilistic runs */
  seed?: number;
  /** Only inject faults on requests whose path starts with this prefix */
  pathPrefix?: string;
  /** Scenario-specific tuning (delayMs, retryAfterSeconds, dropAfterChunks, toolName) */
  scenarioConfig?: ScenarioConfig;
  /** Optional callback invoked for every handled request */
  onEvent?: (event: FaultEvent) => void;
}

export interface RunningFaultProxy {
  url: string;
  port: number;
  stats: () => ProxyStats;
  reset: () => void;
  close: () => Promise<void>;
}

export type McpFaultScenarioId =
  | "tool-error"
  | "tool-is-error"
  | "malformed-jsonrpc"
  | "slow-tool"
  | "tool-timeout"
  | "crash-mid-call"
  | "schema-drift";

export interface McpProxyOptions {
  /** Command and arguments to spawn the downstream MCP stdio server */
  command: string;
  args: string[];
  /** Fault scenario to inject on matching MCP JSON-RPC requests */
  scenario: McpFaultScenarioId;
  /** Only inject faults on the first N matching requests (0/undefined = every matching request) */
  failFirst?: number;
  /** Optional MCP method filter (default: "tools/call", or "tools/list" for schema-drift) */
  matchMethod?: string;
  /** Optional tool name filter for `tools/call` (e.g. "read_file") */
  matchTool?: string;
  /** Delay in milliseconds for `slow-tool` (default: 1500) */
  delayMs?: number;
  /** Extra environment variables for the child server */
  env?: Record<string, string | undefined>;
  /** Working directory for the child server */
  cwd?: string;
  /** Log callback (written to stderr in CLI mode so stdout stays clean JSON-RPC!) */
  onLog?: (msg: string) => void;
}
