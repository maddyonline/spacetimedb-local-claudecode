import { useState, useEffect, useRef, useCallback } from 'react';
import './App.css';
import { tables, reducers } from './module_bindings';
import { useSpacetimeDB, useTable, useReducer } from 'spacetimedb/react';

function App() {
  const { identity, isActive: connected } = useSpacetimeDB();
  const [conversations] = useTable(tables.conversation);
  const [commands] = useTable(tables.command);
  const [contentBlocks] = useTable(tables.contentBlock);
  const [servers] = useTable(tables.server);
  const [users] = useTable(tables.user);

  const createConversation = useReducer(reducers.createConversation);
  const submitCommand = useReducer(reducers.submitCommand);
  const setDisplayName = useReducer(reducers.setDisplayName);

  const [selectedConvId, setSelectedConvId] = useState<bigint | null>(null);
  const [promptText, setPromptText] = useState('');
  const [newConvTitle, setNewConvTitle] = useState('');
  const [showNewConv, setShowNewConv] = useState(false);
  const outputRef = useRef<HTMLDivElement>(null);

  // Filter conversations to only show the current user's
  const myConversations = identity
    ? conversations
        .filter(c => c.ownerId.toHexString() === identity.toHexString())
        .sort((a, b) => {
          const aTime = Number(a.updatedAt.microsSinceUnixEpoch / 1000n);
          const bTime = Number(b.updatedAt.microsSinceUnixEpoch / 1000n);
          return bTime - aTime;
        })
    : [];

  // Auto-select newest conversation
  useEffect(() => {
    if (myConversations.length > 0 && selectedConvId === null) {
      setSelectedConvId(myConversations[0].id);
    }
  }, [myConversations.length, selectedConvId]);

  const selectedConv = conversations.find(c => c.id === selectedConvId);

  // Commands for selected conversation, sorted by creation time
  const convCommands = commands
    .filter(c => c.conversationId === selectedConvId)
    .sort((a, b) => Number(a.createdAt.microsSinceUnixEpoch - b.createdAt.microsSinceUnixEpoch));

  // Auto-scroll
  useEffect(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [contentBlocks]);

  const onCreateConversation = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (!newConvTitle.trim()) return;
      createConversation({ title: newConvTitle.trim() });
      setNewConvTitle('');
      setShowNewConv(false);
    },
    [newConvTitle, createConversation]
  );

  const onSubmitPrompt = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (!promptText.trim() || !selectedConvId) return;
      submitCommand({ conversationId: selectedConvId, prompt: promptText.trim() });
      setPromptText('');
    },
    [promptText, selectedConvId, submitCommand]
  );

  const onlineServers = servers.filter(s => s.status !== 'offline');

  // Current user
  const currentUser = identity
    ? users.find(u => u.identity.toHexString() === identity.toHexString())
    : null;

  if (!connected) {
    return (
      <div className="app">
        <div className="connecting">Connecting to SpacetimeDB...</div>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="header">
        <h1>Claude Code</h1>
        <div className="header-right">
          <div className="server-status">
            <span
              className={`status-dot ${onlineServers.length > 0 ? 'connected' : ''}`}
            />
            <span className="status-text">
              {onlineServers.length} runner{onlineServers.length !== 1 ? 's' : ''}
            </span>
          </div>
          {selectedConv && (
            <span className={`session-status ${selectedConv.status}`}>
              {selectedConv.status}
            </span>
          )}
          <span className="identity-badge">
            {currentUser?.displayName ||
              identity?.toHexString().substring(0, 8)}
          </span>
        </div>
      </header>

      <div className="layout">
        {/* Sidebar */}
        <aside className="sidebar">
          <div className="sidebar-header">
            <h2>Conversations</h2>
            <button
              className="new-conv-btn"
              onClick={() => setShowNewConv(!showNewConv)}
            >
              +
            </button>
          </div>

          {showNewConv && (
            <form className="new-conv-form" onSubmit={onCreateConversation}>
              <input
                type="text"
                placeholder="Conversation title..."
                value={newConvTitle}
                onChange={e => setNewConvTitle(e.target.value)}
                autoFocus
              />
              <button type="submit">Create</button>
            </form>
          )}

          {myConversations.length === 0 && !showNewConv && (
            <p className="empty">
              No conversations yet. Click + to start one.
            </p>
          )}

          {myConversations.map(conv => {
            const date = new Date(
              Number(conv.updatedAt.microsSinceUnixEpoch / 1000n)
            );
            const cmdCount = commands.filter(
              c => c.conversationId === conv.id
            ).length;
            return (
              <button
                key={conv.id.toString()}
                className={`session-item ${conv.id === selectedConvId ? 'active' : ''}`}
                onClick={() => setSelectedConvId(conv.id)}
              >
                <div className="session-prompt">{conv.title}</div>
                <div className="session-meta">
                  <span className={`status-badge ${conv.status}`}>
                    {conv.status}
                  </span>
                  <span className="session-time">
                    {cmdCount} cmd{cmdCount !== 1 ? 's' : ''} &middot;{' '}
                    {date.toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              </button>
            );
          })}
        </aside>

        {/* Main content */}
        <div className="main-column">
          <main className="content" ref={outputRef}>
            {!selectedConv && (
              <div className="waiting">
                Select or create a conversation to get started.
              </div>
            )}

            {selectedConv && convCommands.length === 0 && (
              <div className="waiting">
                No messages yet. Send a prompt below.
              </div>
            )}

            {convCommands.map(cmd => (
              <CommandView
                key={cmd.id.toString()}
                cmd={cmd}
                contentBlocks={contentBlocks.filter(
                  b => b.commandId === cmd.id
                )}
              />
            ))}

            {selectedConv?.status === 'running' && (
              <div className="running-indicator">
                <span className="spinner" /> Running...
              </div>
            )}
          </main>

          {/* Prompt input */}
          {selectedConv && (
            <form className="prompt-bar" onSubmit={onSubmitPrompt}>
              <input
                type="text"
                className="prompt-input"
                placeholder="Send a message..."
                value={promptText}
                onChange={e => setPromptText(e.target.value)}
                disabled={selectedConv.status === 'running'}
              />
              <button
                type="submit"
                className="send-btn"
                disabled={
                  !promptText.trim() || selectedConv.status === 'running'
                }
              >
                Send
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// CommandView — renders a single prompt/response cycle
// ---------------------------------------------------------------------------

function CommandView({
  cmd,
  contentBlocks,
}: {
  cmd: any;
  contentBlocks: any[];
}) {
  const sortedBlocks = [...contentBlocks].sort(
    (a, b) => Number(a.seqNum - b.seqNum)
  );

  return (
    <div className="command-group">
      {/* User prompt */}
      <div className="user-prompt">
        <div className="prompt-icon">You</div>
        <div className="prompt-content">{cmd.prompt}</div>
        {cmd.status === 'pending' && (
          <span className="cmd-status pending">queued</span>
        )}
        {cmd.status === 'claimed' && (
          <span className="cmd-status claimed">claimed</span>
        )}
        {cmd.status === 'failed' && (
          <span className="cmd-status failed">
            failed: {cmd.errorMessage}
          </span>
        )}
      </div>

      {/* Response blocks */}
      {sortedBlocks.length > 0 && (
        <div className="response">
          <div className="response-icon">Claude</div>
          <div className="response-content">
            {sortedBlocks.map(block => (
              <div
                key={block.id.toString()}
                className={`block block-${block.blockType}`}
              >
                {block.blockType === 'text' && (
                  <div className="text-block">
                    <pre>{block.content}</pre>
                    {!block.isComplete && <span className="cursor" />}
                  </div>
                )}

                {block.blockType === 'tool_use' && (
                  <div className="tool-block">
                    <div className="tool-header">
                      <span className="tool-icon">&#9881;</span>
                      <span className="tool-name">{block.toolName}</span>
                      {!block.isComplete && <span className="spinner" />}
                      {block.isComplete && (
                        <span className="tool-done">done</span>
                      )}
                    </div>
                    {block.content && (
                      <details className="tool-input">
                        <summary>Input</summary>
                        <pre>{formatJson(block.content)}</pre>
                      </details>
                    )}
                  </div>
                )}

                {block.blockType === 'tool_result' && (
                  <div className="result-block">
                    <details>
                      <summary className="result-header">
                        Tool Result
                      </summary>
                      <pre>{block.content}</pre>
                    </details>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function formatJson(s: string): string {
  try {
    return JSON.stringify(JSON.parse(s), null, 2);
  } catch {
    return s;
  }
}

export default App;
