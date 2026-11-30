import { z } from "zod";

const gatewayEnvSchema = z.object({
  GATEWAY_PORT: z.coerce.number().int().min(1).max(65535).default(8787),
});

export type GatewayEnv = z.infer<typeof gatewayEnvSchema>;

export class EnvValidationError extends Error {
  public readonly issues: z.ZodIssue[];

  public constructor(issues: z.ZodIssue[]) {
    super(`Invalid gateway environment: ${issues.map((issue) => issue.message).join("; ")}`);
    this.name = "EnvValidationError";
    this.issues = issues;
  }
}

export function parseGatewayEnv(rawEnv: Record<string, string | undefined>): GatewayEnv {
  const result = gatewayEnvSchema.safeParse(rawEnv);
  if (!result.success) {
    throw new EnvValidationError(result.error.issues);
  }
  return result.data;
}
