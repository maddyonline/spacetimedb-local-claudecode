import { spawn, type ChildProcess } from 'child_process';
import { createInterface } from 'readline';
import { randomUUID } from 'crypto';
import { hostname } from 'os';
import { DbConnection } from './src/module_bindings/index.ts';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const SPACETIMEDB_URI =
  process.env.SPACETIMEDB_URI || 'wss://maincloud.spacetimedb.com';
const DB_NAME = process.env.SPACETIMEDB_DB_NAME || 'personal-dev-g2z43';
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const HEARTBEAT_INTERVAL_MS = 30_000;
const FLUSH_INTERVAL_MS = 150;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const serverId = randomUUID();
let conn: DbConnection;
let processing = false;

// Stream parsing state (reset per command)
let currentCommandId = 0n;
let seqNum = 0n;
const blockIndexToSeq = new Map<number, bigint>();
const textBuffers = new Map<bigint, string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

console.log(`Runner starting...`);
console.log(`  Server ID: ${serverId}`);
console.log(`  Hostname:  ${hostname()}`);
console.log(`  DB:        ${DB_NAME}`);
console.log(`  URI:       ${SPACETIMEDB_URI}`);
console.log('---');

conn = DbConnection.builder()
  .withUri(SPACETIMEDB_URI)
  .withDatabaseName(DB_NAME)
  .onConnect((_conn, identity, _token) => {
    console.log(`Connected as ${identity.toHexString()}`);

    _conn
      .subscriptionBuilder()
      .onApplied(() => {
        console.log('Subscription applied. Registering server...');
        _conn.reducers.registerServer({
          serverId,
          hostname: hostname(),
        });
        console.log('Server registered. Watching for commands...');

        // Start heartbeat
        setInterval(() => {
          _conn.reducers.serverHeartbeat({ serverId });
        }, HEARTBEAT_INTERVAL_MS);

        // Start polling for pending commands
        pollForWork(_conn);
        setInterval(() => pollForWork(_conn), 3000);
      })
      .subscribeToAllTables();
  })
  .onConnectError((_ctx, err) => {
    console.error('Connection error:', err);
    process.exit(1);
  })
  .onDisconnect(() => {
    console.log('Disconnected');
  })
  .build();

// ---------------------------------------------------------------------------
// Command queue polling
// ---------------------------------------------------------------------------

function pollForWork(conn: DbConnection) {
  if (processing) return;

  // Find oldest pending command
  // We iterate all commands and find pending ones
  // (the byStatus index isn't available on the client — we filter in JS)
  let oldest: any = null;
  for (const cmd of conn.db.command.iter()) {
    if (cmd.status === 'pending') {
      if (!oldest || cmd.createdAt.microsSinceUnixEpoch < oldest.createdAt.microsSinceUnixEpoch) {
        oldest = cmd;
      }
    }
  }

  if (oldest) {
    processing = true;
    console.log(`\nClaiming command ${oldest.id} (conv ${oldest.conversationId}): "${oldest.prompt.substring(0, 60)}..."`);
    conn.reducers.claimCommand({ commandId: oldest.id, serverId });

    // Give SpacetimeDB a moment to process the claim, then start
    setTimeout(() => {
      processCommand(conn, oldest);
    }, 500);
  }
}

// ---------------------------------------------------------------------------
// Process a claimed command
// ---------------------------------------------------------------------------

async function processCommand(conn: DbConnection, cmd: any) {
  currentCommandId = cmd.id;
  seqNum = 0n;
  blockIndexToSeq.clear();
  textBuffers.clear();

  // Look up conversation for --resume
  let claudeSessionId: string | undefined;
  for (const conv of conn.db.conversation.iter()) {
    if (conv.id === cmd.conversationId) {
      claudeSessionId = conv.claudeSessionId;
      break;
    }
  }

  // Mark command as running
  conn.reducers.updateCommandStatus({ commandId: cmd.id, status: 'running' });

  // Build claude args
  const args = [
    '--dangerously-skip-permissions',
    '--verbose',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
  ];

  if (claudeSessionId) {
    args.push('--resume', claudeSessionId);
    console.log(`  Resuming Claude session: ${claudeSessionId}`);
  }

  args.push('-p', cmd.prompt);

  console.log(`  Spawning: ${CLAUDE_BIN} ${args.slice(0, 5).join(' ')}...`);

  const child = spawn(CLAUDE_BIN, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NO_COLOR: '1' },
  });

  let capturedSessionId: string | undefined;

  const rl = createInterface({ input: child.stdout! });
  rl.on('line', line => {
    const result = handleLine(conn, line);
    if (result?.sessionId) {
      capturedSessionId = result.sessionId;
    }
  });

  child.stderr?.on('data', (data: Buffer) => {
    process.stderr.write(data);
  });

  child.on('exit', code => {
    console.log(`  Claude exited with code ${code}`);
    flushAllBuffers(conn);

    conn.reducers.completeCommand({
      commandId: cmd.id,
      claudeSessionId: capturedSessionId,
      errorMessage: code !== 0 ? `Process exited with code ${code}` : undefined,
    });

    processing = false;
    // Check for more work immediately
    setTimeout(() => pollForWork(conn), 500);
  });

  child.on('error', err => {
    console.error(`  Failed to spawn claude: ${err.message}`);
    conn.reducers.completeCommand({
      commandId: cmd.id,
      claudeSessionId: undefined,
      errorMessage: `Spawn error: ${err.message}`,
    });
    processing = false;
  });
}

// ---------------------------------------------------------------------------
// NDJSON line handler
// ---------------------------------------------------------------------------

function handleLine(
  conn: DbConnection,
  line: string
): { sessionId?: string } | undefined {
  let event: any;
  try {
    event = JSON.parse(line);
  } catch {
    return;
  }

  if (event.type === 'stream_event') {
    handleStreamEvent(conn, event.event);
  } else if (event.type === 'user') {
    handleUserMessage(conn, event);
  } else if (event.type === 'result') {
    return handleResult(conn, event);
  }
}

function handleStreamEvent(conn: DbConnection, ev: any) {
  if (!ev || !ev.type) return;

  switch (ev.type) {
    case 'content_block_start': {
      const idx = ev.index as number;
      const block = ev.content_block;
      const currentSeq = seqNum++;
      blockIndexToSeq.set(idx, currentSeq);

      const blockType =
        block.type === 'tool_use' || block.type === 'server_tool_use'
          ? 'tool_use'
          : 'text';
      const toolName = block.name || undefined;

      conn.reducers.startBlock({
        commandId: currentCommandId,
        seqNum: currentSeq,
        blockType,
        toolName,
      });

      if (blockType === 'text') {
        process.stdout.write('');
      } else {
        console.log(`\n  [Tool: ${toolName}]`);
      }
      break;
    }

    case 'content_block_delta': {
      const idx = ev.index as number;
      const seq = blockIndexToSeq.get(idx);
      if (seq === undefined) return;

      const delta = ev.delta;
      if (delta.type === 'text_delta' && delta.text) {
        bufferText(conn, seq, delta.text);
        process.stdout.write(delta.text);
      } else if (delta.type === 'input_json_delta' && delta.partial_json) {
        bufferText(conn, seq, delta.partial_json);
      }
      break;
    }

    case 'content_block_stop': {
      const idx = ev.index as number;
      const seq = blockIndexToSeq.get(idx);
      if (seq === undefined) return;

      flushBuffer(conn, seq);
      conn.reducers.completeBlock({ commandId: currentCommandId, seqNum: seq });
      blockIndexToSeq.delete(idx);
      break;
    }
  }
}

function handleUserMessage(conn: DbConnection, event: any) {
  const message = event.message;
  if (!message?.content) return;

  for (const block of message.content) {
    if (block.type === 'tool_result') {
      const currentSeq = seqNum++;

      let content = '';
      if (typeof block.content === 'string') {
        content = block.content;
      } else if (Array.isArray(block.content)) {
        content = block.content
          .filter((c: any) => c.type === 'text')
          .map((c: any) => c.text)
          .join('\n');
      }

      if (content.length > 10000) {
        content = content.substring(0, 10000) + '\n... (truncated)';
      }

      conn.reducers.startBlock({
        commandId: currentCommandId,
        seqNum: currentSeq,
        blockType: 'tool_result',
        toolName: undefined,
      });
      if (content) {
        conn.reducers.appendBlock({
          commandId: currentCommandId,
          seqNum: currentSeq,
          text: content,
        });
      }
      conn.reducers.completeBlock({
        commandId: currentCommandId,
        seqNum: currentSeq,
      });
    }
  }
}

function handleResult(
  conn: DbConnection,
  event: any
): { sessionId?: string } | undefined {
  if (event.cost_usd !== undefined) {
    console.log(`\n  Cost: $${event.cost_usd.toFixed(4)}`);
  }
  return { sessionId: event.session_id };
}

// ---------------------------------------------------------------------------
// Text buffering
// ---------------------------------------------------------------------------

function bufferText(conn: DbConnection, seq: bigint, text: string) {
  const existing = textBuffers.get(seq) || '';
  textBuffers.set(seq, existing + text);

  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushAllBuffers(conn);
      flushTimer = null;
    }, FLUSH_INTERVAL_MS);
  }
}

function flushBuffer(conn: DbConnection, seq: bigint) {
  const text = textBuffers.get(seq);
  if (text) {
    conn.reducers.appendBlock({
      commandId: currentCommandId,
      seqNum: seq,
      text,
    });
    textBuffers.delete(seq);
  }
}

function flushAllBuffers(conn: DbConnection) {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  for (const [seq, text] of textBuffers) {
    if (text) {
      conn.reducers.appendBlock({
        commandId: currentCommandId,
        seqNum: seq,
        text,
      });
    }
  }
  textBuffers.clear();
}
