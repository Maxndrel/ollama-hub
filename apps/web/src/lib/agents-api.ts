import { z } from "zod";
import { apiDelete, apiGet, apiJson } from "./api";

const versionSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  version: z.number(),
  model: z.string(),
  systemPrompt: z.string(),
  params: z.record(z.string(), z.unknown()),
  tools: z.array(z.string()),
  maxSteps: z.number(),
  createdAt: z.number(),
});
const agentSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  currentVersionId: z.string().nullable(),
  createdAt: z.number(),
});
const agentEntrySchema = z.object({
  agent: agentSchema,
  version: versionSchema.nullable(),
});

export type AgentVersionEntry = z.infer<typeof versionSchema>;
export type AgentEntry = z.infer<typeof agentEntrySchema>;

export interface AgentInput {
  readonly name: string;
  readonly model: string;
  readonly systemPrompt: string;
  readonly maxSteps: number;
  readonly tools: readonly string[];
}

const toolInfoSchema = z.object({
  name: z.string(),
  description: z.string(),
  permission: z.enum(["read", "write", "dangerous"]),
});
export type ToolInfo = z.infer<typeof toolInfoSchema>;

export function listTools(): Promise<ToolInfo[]> {
  return apiGet("/api/tools", z.array(toolInfoSchema));
}

export function listAgents(): Promise<AgentEntry[]> {
  return apiGet("/api/agents", z.array(agentEntrySchema));
}

export function listAgentVersions(id: string): Promise<AgentVersionEntry[]> {
  return apiGet(`/api/agents/${id}/versions`, z.array(versionSchema));
}

export function createAgent(input: AgentInput): Promise<AgentEntry> {
  return apiJson("POST", "/api/agents", input, agentEntrySchema);
}

export function updateAgent(id: string, input: AgentInput): Promise<AgentEntry> {
  return apiJson("PUT", `/api/agents/${id}`, input, agentEntrySchema);
}

export function deleteAgent(id: string): Promise<void> {
  return apiDelete(`/api/agents/${id}`);
}
