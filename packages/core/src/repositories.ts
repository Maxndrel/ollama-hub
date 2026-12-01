import type {
  Conversation,
  CreateConversationInput,
  CreateMessageInput,
  CreateNodeInput,
  Message,
  Node,
  UpdateConversationInput,
  UpdateMessageInput,
  UpdateNodeInput,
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

export interface Storage {
  readonly nodes: NodeRepo;
  readonly conversations: ConversationRepo;
  readonly messages: MessageRepo;
  close(): void;
}
