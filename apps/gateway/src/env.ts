import { localhostUrlSchema } from "@hub/shared";
import { z } from "zod";

const DEFAULT_CORS_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173";

const originListSchema = z
  .string()
  .transform((value) =>
    value
      .split(",")
      .map((origin) => origin.trim().replace(/\/+$/, ""))
      .filter((origin) => origin.length > 0),
  )
  .pipe(z.array(z.url()));

function isTimeZone(value: string): boolean {
  try {
    Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const gatewayEnvSchema = z
  .object({
    GATEWAY_PORT: z.coerce.number().int().min(1).max(65535).default(8787),
    DB_PATH: z.string().min(1).default("./data/hub.db"),
    OLLAMA_URL: localhostUrlSchema.default("http://127.0.0.1:11434"),
    OLLAMA_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600_000).default(15_000),
    AUTH_TOKEN: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.string().min(16, "must be at least 16 characters").optional(),
    ),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
    CORS_ORIGINS: originListSchema.prefault(DEFAULT_CORS_ORIGINS),
    DEFAULT_MODEL: z.string().min(1).default("qwen3:1.7b"),
    /** Must match the context length Ollama runs with: changing it forces a model reload. */
    NUM_CTX: z.coerce.number().int().min(512).max(131_072).default(8192),
    REPLY_RESERVE: z.coerce.number().int().min(0).default(1024),
    QUEUE_MAX: z.coerce.number().int().min(0).max(1000).default(16),
    JOB_TIMEOUT_MS: z.coerce.number().int().min(1000).max(3_600_000).default(300_000),
    /** How long a write tool waits for your approval. No answer counts as a denial. */
    APPROVAL_TIMEOUT_MS: z.coerce.number().int().min(5000).max(900_000).default(120_000),
    MAX_BODY_BYTES: z.coerce.number().int().min(1024).max(10_000_000).default(65_536),
    CHAT_RATE_BURST: z.coerce.number().int().min(1).max(1000).default(20),
    CHAT_RATE_PER_MINUTE: z.coerce.number().min(1).max(100_000).default(30),
    /** Folder the read_file tool may read from. Relative paths resolve like DB_PATH. */
    TOOLS_SANDBOX_DIR: z.string().min(1).default("./data/sandbox"),
    /** Folder holding the built web app (apps/web/dist). Unset means the gateway serves only the API. */
    WEB_DIST_DIR: z.preprocess((value) => (value === "" ? undefined : value), z.string().min(1).optional()),
    /** IANA zone name such as Africa/Lagos. Unset means the machine's own zone. */
    HUB_TIME_ZONE: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.string().refine(isTimeZone, "must be an IANA time zone such as Africa/Lagos").optional(),
    ),
  })
  .refine((env) => env.REPLY_RESERVE < env.NUM_CTX, {
    error: "REPLY_RESERVE must be smaller than NUM_CTX",
    path: ["REPLY_RESERVE"],
  });

export type GatewayEnv = z.infer<typeof gatewayEnvSchema>;

export class EnvValidationError extends Error {
  public readonly issues: z.core.$ZodIssue[];

  public constructor(issues: z.core.$ZodIssue[]) {
    super(
      `Invalid gateway environment: ${issues
        .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
        .join("; ")}`,
    );
    this.name = "EnvValidationError";
    this.issues = issues;
  }
}

export class ConfigError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function parseGatewayEnv(rawEnv: Record<string, string | undefined>): GatewayEnv {
  const result = gatewayEnvSchema.safeParse(rawEnv);
  if (!result.success) {
    throw new EnvValidationError(result.error.issues);
  }
  return result.data;
}

/** The server refuses to start without a token; tests may build the app without one. */
export function requireAuthToken(env: GatewayEnv): string {
  if (env.AUTH_TOKEN === undefined) {
    throw new ConfigError("AUTH_TOKEN is not set. Generate one with: openssl rand -hex 32");
  }
  return env.AUTH_TOKEN;
}
