import { randomUUID } from "node:crypto";
import {
  createTraceReporter,
  type CloudTraceReporter,
  type TraceSpanInput,
  type TraceSpanBase,
} from "@soiljs/cloud";
import type { ModelMetrics } from "./vendor.js";

const endpoint = "https://af.aimo.plus";
let reporter: CloudTraceReporter | undefined;

function getReporter() {
  if (reporter) return reporter;
  const { AF_CLOUD_ENABLED, AF_CLOUD_ENDPOINT, AF_CLOUD_INGEST_TOKEN } =
    process.env;
  if (AF_CLOUD_ENABLED !== "true") return;
  if (
    (AF_CLOUD_ENDPOINT !== undefined && AF_CLOUD_ENDPOINT !== endpoint) ||
    !AF_CLOUD_INGEST_TOKEN ||
    !/^soil_ing_[\w-]{16}_[\w-]{43}$/.test(AF_CLOUD_INGEST_TOKEN)
  )
    return;
  // The SDK disallows redirects. Never send a token to a user-selected URL.
  reporter = createTraceReporter({
    endpoint,
    token: AF_CLOUD_INGEST_TOKEN,
    producer: "hearth",
    payloadMode: "metadata_only",
    maxQueueSize: 64,
    maxBatchSize: 10,
    maxItemBytes: 16 * 1024,
    batchIntervalMs: 1000,
    requestTimeoutMs: 3000,
    onDrop: ({ reason, count }) =>
      console.warn("Hearth trace dropped", reason, count),
  });
  return reporter;
}

export async function flushTraces() {
  const current = reporter;
  reporter = undefined;
  try {
    await current?.close({ flushTimeoutMs: 1000 });
  } catch {
    // Telemetry must not prevent shutdown.
  }
}

const outcomes = new Set([
  "SUMMARY",
  "EXCERPTS",
  "PERSIST_ERROR",
  "LEASE_LOST",
  "SETTINGS_CHANGED",
  "MODEL_UNCERTAIN",
  "MODEL_ERROR",
  "MODEL_AUTH",
  "MODEL_BALANCE",
  "MODEL_RATE",
  "MODEL_TIMEOUT",
  "MODEL_REQUEST",
  "MODEL_SERVICE",
  "MODEL_RESPONSE",
  "MODEL_NETWORK",
  "MODEL_LENGTH",
  "MODEL_FILTER",
  "MODEL_EMPTY",
  "MODEL_FORMAT",
  "MODEL",
]);
const protocols = new Map([
  ["deepseek/chat", "DeepSeek"],
  ["openai/chat", "OpenAI"],
  ["kimi/chat", "Kimi"],
  ["openai-compatible/v1/chat", "OpenAI Compatible"],
]);
const finishes = new Set([
  "stop",
  "length",
  "resource",
  "content_filter",
  "other",
]);

function count(n?: number) {
  return n !== undefined &&
    Number.isSafeInteger(n) &&
    n >= 0 &&
    n <= 2_147_483_647
    ? n
    : undefined;
}

// metadata_only preserves several string attributes. Construct only known values
// here, never forwarding the SDK result, arbitrary model IDs or provider objects.
function generation(id: string, metrics: ModelMetrics) {
  const inputTokens = count(metrics.inputTokens);
  const outputTokens = count(metrics.outputTokens);
  const outputReasoningTokens = count(metrics.reasoningTokens);
  const observed = [inputTokens, outputTokens, outputReasoningTokens].some(
    (n) => n !== undefined,
  );
  const http = count(metrics.status);
  return {
    callId: id,
    modelId: protocols.get(metrics.protocolId ?? ""),
    requestStage:
      http && http >= 100 && http <= 599 ? "HTTP " + http : undefined,
    finishReason:
      metrics.finish && finishes.has(metrics.finish)
        ? metrics.finish
        : undefined,
    usage: observed
      ? {
          inputTokens,
          outputTokens,
          outputReasoningTokens,
          completeness: "partial",
          source: "provider",
        }
      : undefined,
  };
}

const stages = ["request", "parse", "validate", "persist"] as const;
type Stage = (typeof stages)[number];
export interface SummaryTrace {
  readonly id: string;
  start(stage: Stage): void;
  finish(outcome: string, metrics?: ModelMetrics): void;
}

function interval(start: number, end: number) {
  return {
    startedAt: new Date(start).toISOString(),
    endedAt: new Date(end).toISOString(),
    durationMs: end - start,
  };
}

// One immutable snapshot per attempt. A manual retry gets a fresh identity.
// Only a real dispatch starts a generation (the platform counts one physical call).
export function createSummaryTrace(): SummaryTrace {
  const id = randomUUID();
  const start = Date.now();
  const steps = new Map<Stage, number>();
  let done = false;
  let last = start;
  return {
    id,
    start(stage) {
      if (done || !stages.includes(stage) || steps.has(stage)) return;
      last = Math.max(last, Date.now());
      steps.set(stage, last);
    },
    finish(outcome, metrics = {}) {
      if (done) return;
      done = true;
      try {
        const sink = getReporter();
        if (!sink) return;
        const code = outcomes.has(outcome) ? outcome : "UNKNOWN";
        const status =
          code === "SUMMARY" || code === "EXCERPTS" ? "completed" : "failed";
        const end = Math.max(last, Date.now());
        const root = interval(start, end);
        const spans: TraceSpanInput[] = [
          {
            ...root,
            spanId: "summary",
            name: "summary",
            kind: "agent",
            status,
            attributes: {
              agentId: "hearth",
              stepCount: steps.size,
              stopReason: code,
            },
          },
        ];
        const entries = [...steps];
        entries.forEach(([stage, from], i) => {
          const next = entries[i + 1];
          const span: TraceSpanBase = {
            ...interval(from, next ? next[1] : end),
            spanId: stage,
            parentSpanId: "summary",
            name: stage,
            status: next ? "completed" : status,
          };
          spans.push(
            stage === "request"
              ? {
                  ...span,
                  kind: "generation",
                  attributes: generation(id, metrics),
                }
              : { ...span, kind: "tool", attributes: { toolName: stage } },
          );
        });
        sink.report({
          externalTraceId: id,
          name: "Hearth summary / " + code,
          status,
          startedAt: root.startedAt,
          endedAt: root.endedAt,
          spans,
        });
      } catch {
        // A failed observation must never change persistence or retry the model.
      }
    },
  };
}
