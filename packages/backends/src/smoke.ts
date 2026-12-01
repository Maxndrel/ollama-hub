import { OllamaBackend } from "./ollama-backend.js";

const args = process.argv.slice(2).filter((arg) => arg !== "--");
const model = args[0] ?? "qwen3:1.7b";
const prompt = args[1] ?? "Say hello in five words.";
const baseUrl = process.env["OLLAMA_URL"] ?? "http://127.0.0.1:11434";
const think = process.env["SMOKE_THINK"] === "1";

const out = (text: string): void => {
  process.stdout.write(text);
};
const dim = (text: string): string => `\u001b[2m${text}\u001b[0m`;

async function main(): Promise<void> {
  const backend = new OllamaBackend({ baseUrl });

  const health = await backend.health();
  if (!health.ok) {
    out(`Ollama is not reachable at ${baseUrl}\n`);
    process.exitCode = 1;
    return;
  }
  out(`Ollama up, version ${health.version ?? "unknown"}\n`);

  const installed = await backend.listModels();
  out(`Installed: ${installed.map((m) => m.name).join(", ")}\n`);
  const running = await backend.listRunning();
  const runningText =
    running.length === 0
      ? "(none)"
      : running
          .map((r) => `${r.name} (${(r.sizeVramBytes / 1e9).toFixed(2)} GB in VRAM)`)
          .join(", ");
  out(`Running: ${runningText}\n\n`);
  out(`> ${model} (think=${String(think)}): ${prompt}\n\n`);

  for await (const event of backend.chat({
    model,
    messages: [{ role: "user", content: prompt }],
    think,
    options: { numCtx: 4096, numPredict: 300 },
  })) {
    if (event.type === "thinking") {
      out(dim(event.delta));
    } else if (event.type === "content") {
      out(event.delta);
    } else if (event.type === "done") {
      const m = event.metrics;
      out(
        `\n\n--- ${String(m.completionTokens)} tokens at ${m.tokensPerSecond.toFixed(1)} tok/s, ` +
          `load ${m.loadDurationMs.toFixed(0)} ms, total ${m.totalDurationMs.toFixed(0)} ms ` +
          `(${event.doneReason})\n`,
      );
    }
  }
}

main().catch((error: unknown) => {
  out(`\nSmoke test failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
