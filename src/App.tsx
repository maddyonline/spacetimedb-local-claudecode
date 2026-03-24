import { useState, useEffect, useRef } from 'react';
import './App.css';
import { tables } from './module_bindings';
import { useSpacetimeDB, useTable } from 'spacetimedb/react';

function App() {
  const { isActive: connected } = useSpacetimeDB();
  const [sessions] = useTable(tables.session);
  const [contentBlocks] = useTable(tables.contentBlock);
  const [selectedSessionId, setSelectedSessionId] = useState<bigint | null>(
    null
  );
  const outputRef = useRef<HTMLDivElement>(null);

  // Sort sessions by startedAt descending (newest first)
  const sortedSessions = [...sessions].sort((a, b) => {
    const aTime = Number(a.startedAt.microsSinceUnixEpoch / 1000n);
    const bTime = Number(b.startedAt.microsSinceUnixEpoch / 1000n);
    return bTime - aTime;
  });

  // Auto-select the newest session
  useEffect(() => {
    if (sortedSessions.length > 0 && selectedSessionId === null) {
      setSelectedSessionId(sortedSessions[0].id);
    }
  }, [sortedSessions.length, selectedSessionId]);

  // Auto-select newly created sessions
  useEffect(() => {
    if (sortedSessions.length > 0) {
      const newest = sortedSessions[0];
      if (newest.status === 'running') {
        setSelectedSessionId(newest.id);
      }
    }
  }, [sortedSessions.length]);

  // Get blocks for the selected session, sorted by seqNum
  const sessionBlocks = contentBlocks
    .filter(b => b.sessionId === selectedSessionId)
    .sort((a, b) => Number(a.seqNum - b.seqNum));

  const currentSession = sessions.find(s => s.id === selectedSessionId);

  // Auto-scroll to bottom when new content arrives
  useEffect(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [sessionBlocks]);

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
        <h1>Claude Code Viewer</h1>
        <span className="status-dot connected" />
        <span className="status-text">Connected</span>
        {currentSession && (
          <span className={`session-status ${currentSession.status}`}>
            {currentSession.status}
          </span>
        )}
      </header>

      <div className="layout">
        {/* Sidebar: session list */}
        <aside className="sidebar">
          <h2>Sessions</h2>
          {sortedSessions.length === 0 && (
            <p className="empty">No sessions yet. Run the runner CLI to start one.</p>
          )}
          {sortedSessions.map(session => {
            const date = new Date(
              Number(session.startedAt.microsSinceUnixEpoch / 1000n)
            );
            return (
              <button
                key={session.id.toString()}
                className={`session-item ${session.id === selectedSessionId ? 'active' : ''}`}
                onClick={() => setSelectedSessionId(session.id)}
              >
                <div className="session-prompt">
                  {session.prompt.length > 60
                    ? session.prompt.substring(0, 60) + '...'
                    : session.prompt}
                </div>
                <div className="session-meta">
                  <span className={`status-badge ${session.status}`}>
                    {session.status}
                  </span>
                  <span className="session-time">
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

        {/* Main content: blocks */}
        <main className="content" ref={outputRef}>
          {currentSession && (
            <div className="prompt-banner">
              <span className="prompt-label">Prompt:</span>
              <span className="prompt-text">{currentSession.prompt}</span>
            </div>
          )}

          {sessionBlocks.length === 0 && currentSession && (
            <div className="waiting">Waiting for output...</div>
          )}

          {sessionBlocks.map(block => (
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
                    {!block.isComplete && (
                      <span className="spinner" />
                    )}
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
                    <summary className="result-header">Tool Result</summary>
                    <pre>{block.content}</pre>
                  </details>
                </div>
              )}
            </div>
          ))}

          {currentSession?.status === 'running' && (
            <div className="running-indicator">
              <span className="spinner" /> Running...
            </div>
          )}
        </main>
      </div>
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
