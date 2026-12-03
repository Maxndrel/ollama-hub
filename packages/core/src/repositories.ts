import type {
  Agent,
  AgentVersion,
  Conversation,
  CreateAgentInput,
  CreateConversationInput,
  CreateMessageInput,
  CreateNodeInput,
  CreateRunInput,
  CreateRunStepInput,
  Message,
  ModelSettings,
  Node,
  Run,
  RunStatus,
  RunStep,
  UpdateAgentInput,
  UpdateConversationInput,
  UpdateMessageInput,
  UpdateModelSettingsInput,
  UpdateNodeInput,
  UpdateRunInput,
} from "@hub/shared";

export interface ListNodesOptions {
  enabledOnly?: boolean;
}

export interface NodeRepo {
  create(input: CreateNodeInput): Promise<Node>;
  getById(id: string): Promise<Node | null>;
  list(options?: ListNodesOptions): Promise<Node[]>;
  update(id: string, input: UpdateNodeInput): Promise<Node | null>;
  delete(id: string): Promise<boolean>;
}

export interface ListConversationsOptions {
  userId?: string;
  limit?: number;
  offset?: number;
}

export interface ConversationRepo {
  create(input: CreateConversationInput): Promise<Conversation>;
  getById(id: string): Promise<Conversation | null>;
  list(options?: ListConversationsOptions): Promise<Conversation[]>;
  update(id: string, input: UpdateConversationInput): Promise<Conversation | null>;
  delete(id: string): Promise<boolean>;
}

export interface ListMessagesOptions {
  conversationId?: string;
  limit?: number;
  offset?: number;
}

export interface MessageRepo {
  create(input: CreateMessageInput): Promise<Message>;
  getById(id: string): Promise<Message | null>;
  list(options?: ListMessagesOptions): Promise<Message[]>;
  update(id: string, input: UpdateMessageInput): Promise<Message | null>;
  delete(id: string): Promise<boolean>;
}

export interface ListRunsOptions {
  status?: RunStatus;
  limit?: number;
  offset?: number;
}

export interface RunRepo {
  /** Creates a run in the "queued" state. */
  create(input: CreateRunInput): Promise<Run>;
  getById(id: string): Promise<Run | null>;
  /** Newest first. */
  list(options?: ListRunsOptions): Promise<Run[]>;
  update(id: string, input: UpdateRunInput): Promise<Run | null>;
  /** Appends a step with the next index. Returns null when the run does not exist. */
  addStep(input: CreateRunStepInput): Promise<RunStep | null>;
  /** Oldest first. */
  listSteps(runId: string): Promise<RunStep[]>;
  /** Marks queued, running and waiting runs as failed (used at startup). Returns how many. */
  failInterrupted(reason: string): Promise<number>;
  delete(id: string): Promise<boolean>;
}

export interface AgentWithVersion {
  readonly agent: Agent;
  /** The version the agent currently points at. */
  readonly version: AgentVersion | null;
}

export interface ListAgentsOptions {
  userId?: string;
  limit?: number;
  offset?: number;
}

export interface AgentRepo {
  /** Creates the agent and its version 1 in one step. */
  create(input: CreateAgentInput): Promise<AgentWithVersion>;
  getById(id: string): Promise<AgentWithVersion | null>;
  list(options?: ListAgentsOptions): Promise<AgentWithVersion[]>;
  /** A rename only renames. Changing a version field adds a new version and points at it. */
  update(id: string, input: UpdateAgentInput): Promise<AgentWithVersion | null>;
  /** Newest first. */
  listVersions(agentId: string): Promise<AgentVersion[]>;
  delete(id: string): Promise<boolean>;
}

export interface ModelSettingsRepo {
  get(model: string): Promise<ModelSettings | null>;
  /** Ordered by model name. */
  list(): Promise<ModelSettings[]>;
  /** Creates the row if missing. A field left out is kept; null clears it to the default. */
  upsert(model: string, input: UpdateModelSettingsInput): Promise<ModelSettings>;
  delete(model: string): Promise<boolean>;
}

export interface Storage {
  readonly agents: AgentRepo;
  readonly runs: RunRepo;
  readonly nodes: NodeRepo;
  readonly conversations: ConversationRepo;
  readonly messages: MessageRepo;
  readonly modelSettings: ModelSettingsRepo;
  close(): void;
}
