import { schema, t, table } from 'spacetimedb/server';

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

const session = table(
  {
    name: 'session',
    public: true,
  },
  {
    id: t.u64().primaryKey(),
    prompt: t.string(),
    status: t.string(), // 'running' | 'completed' | 'error'
    startedAt: t.timestamp(),
  }
);

const contentBlock = table(
  {
    name: 'content_block',
    public: true,
    indexes: [
      {
        accessor: 'bySessionId',
        algorithm: 'btree' as const,
        columns: ['sessionId'],
      },
    ],
  },
  {
    id: t.u64().primaryKey().autoInc(),
    sessionId: t.u64(),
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

const spacetimedb = schema({ session, contentBlock });
export default spacetimedb;

// ---------------------------------------------------------------------------
// Reducers
// ---------------------------------------------------------------------------

export const create_session = spacetimedb.reducer(
  { id: t.u64(), prompt: t.string() },
  (ctx, { id, prompt }) => {
    ctx.db.session.insert({
      id,
      prompt,
      status: 'running',
      startedAt: ctx.timestamp,
    });
  }
);

export const start_block = spacetimedb.reducer(
  {
    sessionId: t.u64(),
    seqNum: t.u64(),
    blockType: t.string(),
    toolName: t.string().optional(),
  },
  (ctx, { sessionId, seqNum, blockType, toolName }) => {
    ctx.db.contentBlock.insert({
      id: 0n,
      sessionId,
      seqNum,
      blockType,
      content: '',
      toolName,
      isComplete: false,
    });
  }
);

export const append_block = spacetimedb.reducer(
  { sessionId: t.u64(), seqNum: t.u64(), text: t.string() },
  (ctx, { sessionId, seqNum, text }) => {
    for (const block of ctx.db.contentBlock.bySessionId.filter(
      sessionId
    )) {
      if (block.seqNum === seqNum) {
        ctx.db.contentBlock.id.update({
          ...block,
          content: block.content + text,
        });
        return;
      }
    }
  }
);

export const complete_block = spacetimedb.reducer(
  { sessionId: t.u64(), seqNum: t.u64() },
  (ctx, { sessionId, seqNum }) => {
    for (const block of ctx.db.contentBlock.bySessionId.filter(
      sessionId
    )) {
      if (block.seqNum === seqNum) {
        ctx.db.contentBlock.id.update({ ...block, isComplete: true });
        return;
      }
    }
  }
);

export const update_session = spacetimedb.reducer(
  { id: t.u64(), status: t.string() },
  (ctx, { id, status }) => {
    const s = ctx.db.session.id.find(id);
    if (s) {
      ctx.db.session.id.update({ ...s, status });
    }
  }
);

export const init = spacetimedb.init(_ctx => {});
