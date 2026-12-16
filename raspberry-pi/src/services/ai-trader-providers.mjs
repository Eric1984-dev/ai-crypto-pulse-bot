import { spawn } from "node:child_process";

// Model providers for the AI Trader. A provider turns (system, user) into text plus the token
// usage the provider itself reported. Secrets are read from the environment by the caller, are
// only sent to the provider's own endpoint and never end up in errors or logs.
export class AiTraderProviderError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "AiTraderProviderError";
    this.code = code;
  }
}

export const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";

export function createAnthropicProvider({ apiKey, model, timeoutMs, maxOutputTokens = 1500, fetchImpl = globalThis.fetch }) {
  if (typeof apiKey !== "string" || apiKey.trim() === "" || typeof fetchImpl !== "function") {
    throw new AiTraderProviderError("AI_TRADER_PROVIDER_NOT_CONFIGURED", "An API key is required.");
  }
  return Object.freeze({
    name: "anthropic",
    model,
    async complete({ system, user }) {
      let response;
      try {
        response = await fetchImpl(ANTHROPIC_MESSAGES_URL, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01"
          },
          body: JSON.stringify({
            model,
            max_tokens: maxOutputTokens,
            system,
            messages: [{ role: "user", content: user }]
          }),
          signal: AbortSignal.timeout(timeoutMs)
        });
      } catch (error) {
        throw new AiTraderProviderError(
          error?.name === "TimeoutError" || error?.name === "AbortError"
            ? "AI_TRADER_PROVIDER_TIMEOUT" : "AI_TRADER_PROVIDER_UNREACHABLE",
          "The model provider could not be reached."
        );
      }
      if (!response.ok) {
        throw new AiTraderProviderError(`AI_TRADER_PROVIDER_HTTP_${response.status}`,
          "The model provider rejected the request.");
      }
      let body;
      try {
        body = await response.json();
      } catch {
        throw new AiTraderProviderError("AI_TRADER_PROVIDER_RESPONSE_INVALID", "The provider response is not JSON.");
      }
      const text = Array.isArray(body?.content)
        ? body.content.filter((part) => part?.type === "text").map((part) => part.text).join("") : "";
      if (text === "") {
        throw new AiTraderProviderError("AI_TRADER_PROVIDER_RESPONSE_INVALID", "The provider returned no text.");
      }
      return Object.freeze({
        text,
        inputTokens: Number.isFinite(body.usage?.input_tokens) ? body.usage.input_tokens : 0,
        outputTokens: Number.isFinite(body.usage?.output_tokens) ? body.usage.output_tokens : 0,
        reportedCostUsd: null
      });
    }
  });
}

// Uses the locally installed, already logged-in Claude Code CLI (`claude -p`). It draws on the
// operator's own Claude plan instead of API credits. Not exercised against a real CLI in tests.
export function createClaudeCliProvider({ command = "claude", model, timeoutMs, spawnImpl = spawn, env = process.env }) {
  return Object.freeze({
    name: "claude-cli",
    model,
    complete({ system, user }) {
      return new Promise((resolve, reject) => {
        let child;
        try {
          // No tools, no skills, no MCP servers, nothing saved to disk: the CLI is used purely as a
          // text model. The API key is removed so the CLI uses the subscription login.
          const childEnv = { ...env };
          delete childEnv.ANTHROPIC_API_KEY;
          child = spawnImpl(command, [
            "-p", "--output-format", "json", "--model", model,
            "--tools", "", "--no-session-persistence", "--disable-slash-commands",
            "--strict-mcp-config", "--append-system-prompt", system
          ], { env: childEnv, stdio: ["pipe", "pipe", "ignore"] });
        } catch {
          reject(new AiTraderProviderError("AI_TRADER_CLI_UNAVAILABLE", "The Claude CLI could not be started."));
          return;
        }
        let out = "";
        let settled = false;
        const finish = (fn, value) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            fn(value);
          }
        };
        const timer = setTimeout(() => {
          child.kill?.();
          finish(reject, new AiTraderProviderError("AI_TRADER_PROVIDER_TIMEOUT", "The Claude CLI timed out."));
        }, timeoutMs);
        child.stdout.on("data", (chunk) => {
          out += chunk;
          if (out.length > 1_000_000) {
            child.kill?.();
            finish(reject, new AiTraderProviderError("AI_TRADER_PROVIDER_RESPONSE_INVALID", "Output too large."));
          }
        });
        child.on("error", () => finish(reject,
          new AiTraderProviderError("AI_TRADER_CLI_UNAVAILABLE", "The Claude CLI could not be started.")));
        child.on("close", (code) => {
          if (code !== 0) {
            finish(reject, new AiTraderProviderError(`AI_TRADER_CLI_EXIT_${code}`, "The Claude CLI failed."));
            return;
          }
          try {
            const body = JSON.parse(out);
            if (typeof body.result !== "string" || body.is_error === true) {
              throw new Error("bad");
            }
            const usage = body.usage ?? {};
            finish(resolve, Object.freeze({
              text: body.result,
              inputTokens: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
                + (usage.cache_read_input_tokens ?? 0),
              outputTokens: usage.output_tokens ?? 0,
              reportedCostUsd: Number.isFinite(body.total_cost_usd) ? body.total_cost_usd : null
            }));
          } catch {
            finish(reject, new AiTraderProviderError("AI_TRADER_PROVIDER_RESPONSE_INVALID",
              "The Claude CLI output could not be read."));
          }
        });
        child.stdin.end(user);
      });
    }
  });
}

export function computeCostUsd({ inputTokens, outputTokens, reportedCostUsd = null }, prices) {
  if (Number.isFinite(reportedCostUsd)) {
    return reportedCostUsd;
  }
  if (!prices || !Number.isFinite(prices.inputPerMtok) || !Number.isFinite(prices.outputPerMtok)) {
    return 0;
  }
  return (inputTokens * prices.inputPerMtok + outputTokens * prices.outputPerMtok) / 1_000_000;
}
