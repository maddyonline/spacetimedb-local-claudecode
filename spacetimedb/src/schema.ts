import { schema, t, table } from 'spacetimedb/server';

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

export const user = table(
  { name: 'user', public: true },
  {
    identity: t.identity().primaryKey(),
    displayName: t.string(),
    online: t.bool(),
    lastSeen: t.timestamp(),
  }
);

export const conversation = table(
  {
    name: 'conversation',
    public: true,
    indexes: [
      { accessor: 'byOwnerId', algorithm: 'btree' as const, columns: ['ownerId'] },
    ],
  },
  {
    id: t.u64().primaryKey().autoInc(),
    ownerId: t.identity(),
    title: t.string(),
    claudeSessionId: t.string().optional(),
    status: t.string(), // 'idle' | 'running' | 'completed' | 'error'
    createdAt: t.timestamp(),
    updatedAt: t.timestamp(),
  }
);

export const command = table(
  {
    name: 'command',
    public: true,
    indexes: [
      { accessor: 'byConversationId', algorithm: 'btree' as const, columns: ['conversationId'] },
      { accessor: 'byStatus', algorithm: 'btree' as const, columns: ['status'] },
    ],
  },
  {
    id: t.u64().primaryKey().autoInc(),
    conversationId: t.u64(),
    prompt: t.string(),
    status: t.string(), // 'pending' | 'claimed' | 'running' | 'done' | 'failed'
    submittedBy: t.identity(),
    claimedBy: t.string().optional(), // serverId
    createdAt: t.timestamp(),
    startedAt: t.timestamp().optional(),
    completedAt: t.timestamp().optional(),
    errorMessage: t.string().optional(),
  }
);

export const server = table(
  { name: 'server', public: true },
  {
    id: t.string().primaryKey(),
    identity: t.identity(),
    hostname: t.string(),
    status: t.string(), // 'online' | 'busy' | 'offline'
    currentCommandId: t.u64().optional(),
    lastHeartbeat: t.timestamp(),
    registeredAt: t.timestamp(),
  }
);

export const contentBlock = table(
  {
    name: 'content_block',
    public: true,
    indexes: [
      { accessor: 'byCommandId', algorithm: 'btree' as const, columns: ['commandId'] },
    ],
  },
  {
    id: t.u64().primaryKey().autoInc(),
    commandId: t.u64(),
    seqNum: t.u64(),
    blockType: t.string(), // 'text' | 'tool_use' | 'tool_result'
    content: t.string(),
    toolName: t.string().optional(),
    isComplete: t.bool(),
  }
);

// ---------------------------------------------------------------------------
// Schema export
// ---------------------------------------------------------------------------

const spacetimedb = schema({ user, conversation, command, server, contentBlock });
export default spacetimedb;
