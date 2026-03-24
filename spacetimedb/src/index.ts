import { t, SenderError } from 'spacetimedb/server';
import spacetimedb from './schema';

export default spacetimedb;

// ---------------------------------------------------------------------------
// Lifecycle hooks
// ---------------------------------------------------------------------------

spacetimedb.clientConnected(ctx => {
  const existing = ctx.db.user.identity.find(ctx.sender);
  if (existing) {
    ctx.db.user.identity.update({
      ...existing,
      online: true,
      lastSeen: ctx.timestamp,
    });
  } else {
    ctx.db.user.insert({
      identity: ctx.sender,
      displayName: '',
      online: true,
      lastSeen: ctx.timestamp,
    });
  }
});

spacetimedb.clientDisconnected(ctx => {
  const existing = ctx.db.user.identity.find(ctx.sender);
  if (existing) {
    ctx.db.user.identity.update({
      ...existing,
      online: false,
      lastSeen: ctx.timestamp,
    });
  }
  // Mark servers owned by this identity as offline
  for (const srv of ctx.db.server.iter()) {
    if (
      srv.identity.toHexString() === ctx.sender.toHexString() &&
      srv.status !== 'offline'
    ) {
      ctx.db.server.id.update({ ...srv, status: 'offline' });
    }
  }
});

export const init = spacetimedb.init(_ctx => {});

// ---------------------------------------------------------------------------
// User reducers
// ---------------------------------------------------------------------------

export const set_display_name = spacetimedb.reducer(
  { displayName: t.string() },
  (ctx, { displayName }) => {
    const user = ctx.db.user.identity.find(ctx.sender);
    if (!user) throw new SenderError('User not found');
    ctx.db.user.identity.update({ ...user, displayName });
  }
);

// ---------------------------------------------------------------------------
// Conversation reducers
// ---------------------------------------------------------------------------

export const create_conversation = spacetimedb.reducer(
  { title: t.string() },
  (ctx, { title }) => {
    ctx.db.conversation.insert({
      id: 0n,
      ownerId: ctx.sender,
      title,
      claudeSessionId: undefined,
      status: 'idle',
      createdAt: ctx.timestamp,
      updatedAt: ctx.timestamp,
    });
  }
);

export const rename_conversation = spacetimedb.reducer(
  { conversationId: t.u64(), title: t.string() },
  (ctx, { conversationId, title }) => {
    const conv = ctx.db.conversation.id.find(conversationId);
    if (!conv) throw new SenderError('Conversation not found');
    if (conv.ownerId.toHexString() !== ctx.sender.toHexString())
      throw new SenderError('Not your conversation');
    ctx.db.conversation.id.update({ ...conv, title, updatedAt: ctx.timestamp });
  }
);

// ---------------------------------------------------------------------------
// Command queue reducers
// ---------------------------------------------------------------------------

export const submit_command = spacetimedb.reducer(
  { conversationId: t.u64(), prompt: t.string() },
  (ctx, { conversationId, prompt }) => {
    const conv = ctx.db.conversation.id.find(conversationId);
    if (!conv) throw new SenderError('Conversation not found');
    if (conv.ownerId.toHexString() !== ctx.sender.toHexString())
      throw new SenderError('Not your conversation');

    ctx.db.command.insert({
      id: 0n,
      conversationId,
      prompt,
      status: 'pending',
      submittedBy: ctx.sender,
      claimedBy: undefined,
      createdAt: ctx.timestamp,
      startedAt: undefined,
      completedAt: undefined,
      errorMessage: undefined,
    });

    ctx.db.conversation.id.update({
      ...conv,
      status: 'running',
      updatedAt: ctx.timestamp,
    });
  }
);

// Atomic claim — SpacetimeDB reducers are serialized, so no race conditions.
export const claim_command = spacetimedb.reducer(
  { commandId: t.u64(), serverId: t.string() },
  (ctx, { commandId, serverId }) => {
    const cmd = ctx.db.command.id.find(commandId);
    if (!cmd) throw new SenderError('Command not found');
    if (cmd.status !== 'pending')
      throw new SenderError('Command already claimed');

    const srv = ctx.db.server.id.find(serverId);
    if (!srv) throw new SenderError('Server not found');
    if (srv.identity.toHexString() !== ctx.sender.toHexString())
      throw new SenderError('Not your server');

    ctx.db.command.id.update({
      ...cmd,
      status: 'claimed',
      claimedBy: serverId,
      startedAt: ctx.timestamp,
    });
    ctx.db.server.id.update({
      ...srv,
      status: 'busy',
      currentCommandId: commandId,
    });
  }
);

export const update_command_status = spacetimedb.reducer(
  { commandId: t.u64(), status: t.string() },
  (ctx, { commandId, status }) => {
    const cmd = ctx.db.command.id.find(commandId);
    if (!cmd) throw new SenderError('Command not found');
    ctx.db.command.id.update({ ...cmd, status });
  }
);

export const complete_command = spacetimedb.reducer(
  {
    commandId: t.u64(),
    claudeSessionId: t.string().optional(),
    errorMessage: t.string().optional(),
  },
  (ctx, { commandId, claudeSessionId, errorMessage }) => {
    const cmd = ctx.db.command.id.find(commandId);
    if (!cmd) throw new SenderError('Command not found');

    const newStatus = errorMessage ? 'failed' : 'done';
    ctx.db.command.id.update({
      ...cmd,
      status: newStatus,
      completedAt: ctx.timestamp,
      errorMessage,
    });

    // Update conversation
    const conv = ctx.db.conversation.id.find(cmd.conversationId);
    if (conv) {
      ctx.db.conversation.id.update({
        ...conv,
        status: errorMessage ? 'error' : 'idle',
        claudeSessionId: claudeSessionId || conv.claudeSessionId,
        updatedAt: ctx.timestamp,
      });
    }

    // Free up the server
    if (cmd.claimedBy) {
      const srv = ctx.db.server.id.find(cmd.claimedBy);
      if (srv) {
        ctx.db.server.id.update({
          ...srv,
          status: 'online',
          currentCommandId: undefined,
        });
      }
    }
  }
);

// ---------------------------------------------------------------------------
// Server registry reducers
// ---------------------------------------------------------------------------

export const register_server = spacetimedb.reducer(
  { serverId: t.string(), hostname: t.string() },
  (ctx, { serverId, hostname }) => {
    const existing = ctx.db.server.id.find(serverId);
    if (existing) {
      ctx.db.server.id.update({
        ...existing,
        status: 'online',
        hostname,
        lastHeartbeat: ctx.timestamp,
      });
    } else {
      ctx.db.server.insert({
        id: serverId,
        identity: ctx.sender,
        hostname,
        status: 'online',
        currentCommandId: undefined,
        lastHeartbeat: ctx.timestamp,
        registeredAt: ctx.timestamp,
      });
    }
  }
);

export const server_heartbeat = spacetimedb.reducer(
  { serverId: t.string() },
  (ctx, { serverId }) => {
    const srv = ctx.db.server.id.find(serverId);
    if (!srv) throw new SenderError('Server not found');
    ctx.db.server.id.update({ ...srv, lastHeartbeat: ctx.timestamp });
  }
);

// ---------------------------------------------------------------------------
// Content block reducers
// ---------------------------------------------------------------------------

export const start_block = spacetimedb.reducer(
  {
    commandId: t.u64(),
    seqNum: t.u64(),
    blockType: t.string(),
    toolName: t.string().optional(),
  },
  (ctx, { commandId, seqNum, blockType, toolName }) => {
    ctx.db.contentBlock.insert({
      id: 0n,
      commandId,
      seqNum,
      blockType,
      content: '',
      toolName,
      isComplete: false,
    });
  }
);

export const append_block = spacetimedb.reducer(
  { commandId: t.u64(), seqNum: t.u64(), text: t.string() },
  (ctx, { commandId, seqNum, text }) => {
    for (const block of ctx.db.contentBlock.byCommandId.filter(commandId)) {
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
  { commandId: t.u64(), seqNum: t.u64() },
  (ctx, { commandId, seqNum }) => {
    for (const block of ctx.db.contentBlock.byCommandId.filter(commandId)) {
      if (block.seqNum === seqNum) {
        ctx.db.contentBlock.id.update({ ...block, isComplete: true });
        return;
      }
    }
  }
);

