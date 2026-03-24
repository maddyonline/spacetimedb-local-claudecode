import { spawn } from 'child_process';
import { createInterface } from 'readline';
import { DbConnection } from './src/module_bindings/index.ts';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const SPACETIMEDB_URI =
  process.env.SPACETIMEDB_URI || 'wss://maincloud.spacetimedb.com';
const DB_NAME = process.env.SPACETIMEDB_DB_NAME || 'personal-dev-g2z43';

const prompt = process.argv.slice(2).join(' ');
if (!prompt) {
  console.error('Usage: npx tsx runner.ts "your prompt"');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const sessionId = BigInt(Date.now());
let seqNum = 0n;

// Map from stream content block index to our seqNum
const blockIndexToSeq = new Map<number, bigint>();

// Text buffering to avoid hammering the DB with per-token reducer calls
const textBuffers = new Map<bigint, string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const FLUSH_INTERVAL_MS = 150;

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

console.log(`Connecting to ${SPACETIMEDB_URI} / ${DB_NAME}`);
console.log(`Session ID: ${sessionId}`);
console.log(`Prompt: ${prompt}`);
console.log('---');

const conn = DbConnection.builder()
  .withUri(SPACETIMEDB_URI)
  .withDatabaseName(DB_NAME)
  .onConnect((_conn, identity, _token) => {
    console.log('Connected as', identity.toHexString());

    _conn
      .subscriptionBuilder()
      .onApplied(() => {
        console.log('Subscription applied, creating session and spawning claudee...');

        // Create the session
        _conn.reducers.createSession({ id: sessionId, prompt });

        // Spawn claude CLI
        // "claudee" is typically a shell alias for "claude --dangerously-skip-permissions"
        // Since spawn can't use shell aliases, we invoke claude directly.
        const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
        const child = spawn(CLAUDE_BIN, [
          '--dangerously-skip-permissions',
          '--verbose',
          '--output-format',
          'stream-json',
          '--include-partial-messages',
          '-p',
          prompt,
        ], {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, NO_COLOR: '1' },
        });

        const rl = createInterface({ input: child.stdout! });
        rl.on('line', line => handleLine(_conn, line));

        child.stderr?.on('data', (data: Buffer) => {
          process.stderr.write(data);
        });

        child.on('exit', code => {
          console.log(`\n--- claudee exited with code ${code} ---`);
          flushAllBuffers(_conn);
          _conn.reducers.updateSession({
            id: sessionId,
            status: code === 0 ? 'completed' : 'error',
          });
          // Give a moment for the last reducer calls to be sent
          setTimeout(() => process.exit(code ?? 1), 2000);
        });

        child.on('error', err => {
          console.error('Failed to spawn claudee:', err.message);
          _conn.reducers.updateSession({ id: sessionId, status: 'error' });
          setTimeout(() => process.exit(1), 1000);
        });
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
// NDJSON line handler
// ---------------------------------------------------------------------------

function handleLine(conn: DbConnection, line: string) {
  let event: any;
  try {
    event = JSON.parse(line);
  } catch {
    return; // skip non-JSON lines
  }

  if (event.type === 'stream_event') {
    handleStreamEvent(conn, event.event);
  } else if (event.type === 'assistant') {
    // Complete assistant message — we already handle via stream events
    // But tool_result blocks only appear in "user" type messages
  } else if (event.type === 'user') {
    handleUserMessage(conn, event);
  } else if (event.type === 'result') {
    handleResult(conn, event);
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
        sessionId,
        seqNum: currentSeq,
        blockType,
        toolName,
      });

      if (blockType === 'text') {
        process.stdout.write('');
      } else {
        console.log(`\n[Tool: ${toolName}]`);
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

      // Flush any buffered text for this block
      flushBuffer(conn, seq);
      conn.reducers.completeBlock({ sessionId, seqNum: seq });
      blockIndexToSeq.delete(idx);
      break;
    }

    // message_start, message_delta, message_stop, ping — ignore
  }
}

function handleUserMessage(conn: DbConnection, event: any) {
  // User messages contain tool results
  const message = event.message;
  if (!message?.content) return;

  for (const block of message.content) {
    if (block.type === 'tool_result') {
      const currentSeq = seqNum++;

      // Extract text content from tool result
      let content = '';
      if (typeof block.content === 'string') {
        content = block.content;
      } else if (Array.isArray(block.content)) {
        content = block.content
          .filter((c: any) => c.type === 'text')
          .map((c: any) => c.text)
          .join('\n');
      }

      // Truncate very long tool results for storage
      if (content.length > 10000) {
        content = content.substring(0, 10000) + '\n... (truncated)';
      }

      conn.reducers.startBlock({
        sessionId,
        seqNum: currentSeq,
        blockType: 'tool_result',
        toolName: undefined,
      });
      if (content) {
        conn.reducers.appendBlock({
          sessionId,
          seqNum: currentSeq,
          text: content,
        });
      }
      conn.reducers.completeBlock({ sessionId, seqNum: currentSeq });
    }
  }
}

function handleResult(conn: DbConnection, event: any) {
  // The result event has the final output and cost info
  if (event.cost_usd !== undefined) {
    console.log(`\nCost: $${event.cost_usd.toFixed(4)}`);
  }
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
    conn.reducers.appendBlock({ sessionId, seqNum: seq, text });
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
      conn.reducers.appendBlock({ sessionId, seqNum: seq, text });
    }
  }
  textBuffers.clear();
}
