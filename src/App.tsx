import { useState, useEffect, useRef, useCallback } from 'react';
import './App.css';
import { tables, reducers } from './module_bindings';
import { useSpacetimeDB, useTable, useReducer } from 'spacetimedb/react';

const MOBILE_BREAKPOINT = 860;

function App() {
  const { isActive: connected } = useSpacetimeDB();
  const [conversations] = useTable(tables.conversation);
  const [commands] = useTable(tables.command);
  const [contentBlocks] = useTable(tables.contentBlock);
  const [servers] = useTable(tables.server);

  const createConversation = useReducer(reducers.createConversation);
  const submitCommand = useReducer(reducers.submitCommand);

  const [selectedConvId, setSelectedConvId] = useState<bigint | null>(null);
  const [promptText, setPromptText] = useState('');
  const [newConvTitle, setNewConvTitle] = useState('');
  const [showNewConv, setShowNewConv] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const outputRef = useRef<HTMLDivElement>(null);

  // Single-player mode: every connected browser sees the same shared conversation list.
  const sharedConversations = [...conversations].sort((a, b) => {
    const aTime = Number(a.updatedAt.microsSinceUnixEpoch / 1000n);
    const bTime = Number(b.updatedAt.microsSinceUnixEpoch / 1000n);
    return bTime - aTime;
  });

  // Auto-select newest conversation
  useEffect(() => {
    if (sharedConversations.length === 0) {
      if (selectedConvId !== null) setSelectedConvId(null);
      return;
    }

    const selectedStillExists = sharedConversations.some(
      c => c.id === selectedConvId
    );

    if (!selectedStillExists) {
      setSelectedConvId(sharedConversations[0].id);
    }
  }, [sharedConversations, selectedConvId]);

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
      if (typeof window !== 'undefined' && window.innerWidth <= MOBILE_BREAKPOINT) {
        setSidebarOpen(false);
      }
    },
    [newConvTitle, createConversation]
  );

  const onSelectConversation = useCallback((conversationId: bigint) => {
    setSelectedConvId(conversationId);
    if (typeof window !== 'undefined' && window.innerWidth <= MOBILE_BREAKPOINT) {
      setSidebarOpen(false);
    }
  }, []);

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
  const selectedUpdatedAt = selectedConv
    ? new Date(Number(selectedConv.updatedAt.microsSinceUnixEpoch / 1000n))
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
        <div className="header-left">
          <button
            type="button"
            className="sidebar-toggle"
            onClick={() => setSidebarOpen(open => !open)}
            aria-label={sidebarOpen ? 'Close conversations' : 'Open conversations'}
            aria-expanded={sidebarOpen}
          >
            <span />
            <span />
            <span />
          </button>
          <div className="brand-stack">
            <span className="brand-kicker">Shared workspace</span>
            <h1>Claude Code</h1>
          </div>
        </div>
        <div className="header-center">
          <span className="header-label">Active conversation</span>
          <span className="header-title">
            {selectedConv?.title ?? 'Select a conversation'}
          </span>
        </div>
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
          <span className="identity-badge">shared</span>
        </div>
      </header>

      <button
        type="button"
        className={`sidebar-backdrop ${sidebarOpen ? 'open' : ''}`}
        aria-label="Close conversations"
        onClick={() => setSidebarOpen(false)}
      />

      <div className="layout">
        {/* Sidebar */}
        <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
          <div className="sidebar-header">
            <h2>Conversations</h2>
            <div className="sidebar-actions">
              <button
                type="button"
                className="new-conv-btn"
                onClick={() => setShowNewConv(!showNewConv)}
              >
                +
              </button>
              <button
                type="button"
                className="sidebar-close"
                onClick={() => setSidebarOpen(false)}
                aria-label="Close conversations"
              >
                x
              </button>
            </div>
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

          {sharedConversations.length === 0 && !showNewConv && (
            <p className="empty">
              No conversations yet. Click + to start one.
            </p>
          )}

          {sharedConversations.map(conv => {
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
                onClick={() => onSelectConversation(conv.id)}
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
          <section className="conversation-banner">
            {selectedConv ? (
              <>
                <div className="conversation-copy">
                  <span className="conversation-kicker">Current thread</span>
                  <h2>{selectedConv.title}</h2>
                </div>
                <div className="conversation-meta">
                  <span>{convCommands.length} cmd{convCommands.length !== 1 ? 's' : ''}</span>
                  {selectedUpdatedAt && (
                    <span>
                      Updated{' '}
                      {selectedUpdatedAt.toLocaleTimeString([], {
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </span>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="conversation-copy">
                  <span className="conversation-kicker">Shared thread</span>
                  <h2>Pick a conversation or start a fresh one</h2>
                </div>
                <button
                  type="button"
                  className="conversation-drawer-btn"
                  onClick={() => setSidebarOpen(true)}
                >
                  Browse conversations
                </button>
              </>
            )}
          </section>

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
