export default function ChatSidebar({ chats, activeId, pendingId, listStatus, listError, onNewChat, onSelect, onDelete }) {
  const locked = pendingId !== null;
  return (
    <aside className="sidebar" aria-label="Chats">
      <button type="button" className="new-chat" onClick={onNewChat} disabled={locked} data-testid="new-chat">
        + New chat
      </button>
      {locked && (
        <p className="lock-note" role="status">
          Switching is disabled while the tutor is answering.
        </p>
      )}
      {listStatus === "loading" && (
        <p className="muted small" role="status" data-testid="list-loading">
          Loading saved conversations…
        </p>
      )}
      {listStatus === "failed" && (
        <p className="list-error" role="alert" data-testid="list-error">
          {listError}
        </p>
      )}
      <ul className="chat-list" data-testid="chat-list">
        {chats.map((chat) => {
          const active = chat.id === activeId;
          const label = chat.title || "New chat";
          const meta = chat.loaded ? `${chat.messages.length} msg${chat.messages.length === 1 ? "" : "s"}` : "not opened yet";
          return (
            <li key={chat.id} className={`chat-item${active ? " active" : ""}`}>
              <button
                type="button"
                className="chat-select"
                onClick={() => onSelect(chat.id)}
                disabled={locked && !active}
                aria-current={active ? "true" : undefined}
                title={`${label}\n${chat.id}`}
                data-testid="chat-item"
                data-chat-id={chat.id}
                data-persisted={chat.persisted ? "true" : "false"}
              >
                <span className="chat-title">{label}</span>
                <span className="chat-meta">
                  {chat.id.slice(0, 8)} · {meta} · {chat.persisted ? "saved" : "not saved yet"}
                  {pendingId === chat.id ? " · waiting…" : ""}
                </span>
              </button>
              <button
                type="button"
                className="chat-delete"
                onClick={() => onDelete(chat.id)}
                disabled={locked}
                aria-label={`Hide "${label}" in this tab`}
                title="Hide in this tab only (a saved chat comes back after refresh)"
                data-testid="chat-delete"
              >
                ×
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
