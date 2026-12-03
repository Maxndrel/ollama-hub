export const SHARED_VERSION = "0.1.0";

export {
  entityIdSchema,
  inferenceMetricsSchema,
  isLocalhostUrl,
  jsonObjectSchema,
  jsonValueSchema,
  localhostUrlSchema,
  timestampMsSchema,
  type EntityId,
  type InferenceMetrics,
  type JsonObject,
  type JsonPrimitive,
  type JsonValue,
  type TimestampMs,
} from "./schemas/common.js";

export { userSchema, type User } from "./schemas/user.js";

export {
  createNodeInputSchema,
  nodeBackendTypeSchema,
  nodeCapacitySchema,
  nodeSchema,
  updateNodeInputSchema,
  type CreateNodeInput,
  type Node,
  type NodeBackendType,
  type NodeCapacity,
  type UpdateNodeInput,
} from "./schemas/node.js";

export {
  conversationSchema,
  createConversationInputSchema,
  updateConversationInputSchema,
  type Conversation,
  type CreateConversationInput,
  type UpdateConversationInput,
} from "./schemas/conversation.js";

export {
  createMessageInputSchema,
  messageRoleSchema,
  messageSchema,
  toolCallSchema,
  updateMessageInputSchema,
  type CreateMessageInput,
  type Message,
  type MessageRole,
  type ToolCall,
  type UpdateMessageInput,
} from "./schemas/message.js";

export {
  agentParamsSchema,
  agentSchema,
  agentVersionSchema,
  type Agent,
  type AgentParams,
  type AgentVersion,
} from "./schemas/agent.js";

export {
  runSchema,
  runStatusSchema,
  runStepSchema,
  runStepTypeSchema,
  type Run,
  type RunStatus,
  type RunStep,
  type RunStepType,
} from "./schemas/run.js";

export * from "./schemas/chat.js";

export {
  createAgentInputSchema,
  updateAgentInputSchema,
  type CreateAgentInput,
  type UpdateAgentInput,
} from "./schemas/agent.js";

export {
  createRunInputSchema,
  createRunStepInputSchema,
  updateRunInputSchema,
  type CreateRunInput,
  type CreateRunStepInput,
  type UpdateRunInput,
} from "./schemas/run.js";

export {
  MAX_NUM_CTX,
  MIN_NUM_CTX,
  modelSettingsSchema,
  updateModelSettingsInputSchema,
  type ModelSettings,
  type UpdateModelSettingsInput,
} from "./schemas/model-settings.js";
