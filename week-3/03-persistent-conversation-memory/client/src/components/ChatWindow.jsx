import { useEffect, useRef } from "react";
import MessageContent from "./MessageContent.jsx";

export default function ChatWindow({ chat, pending, pendingHere, draft, onDraftChange, onSend, onDismissError, onClearServer }) {
  const endRef = useRef(null);
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [chat.id, chat.messages.length, pendingHere]);

  const canSend = draft.trim().length > 0 && !pending && chat.loaded;

  function submit(e) {
    e.preventDefault();
    if (canSend) onSend(draft);
  }

  function onKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (canSend) onSend(draft);
    }
  }

  return (
    <section className="chat" aria-label="Conversation">
      <div className="chat-header">
        <div>
          <h2 data-testid="chat-heading">{chat.title || "New chat"}</h2>
          <p className="conversation-id">
            conversationId <code data-testid="active-id">{chat.id}</code>
          </p>
        </div>
        <button
          type="button"
          className="secondary"
          onClick={onClearServer}
          disabled={pending || !chat.persisted}
          title="DELETE /api/tutor/conversations/:id - deletes this conversation and its messages from MongoDB"
          data-testid="clear-server"
        >
          Delete from database
        </button>
      </div>

      <div className="transcript" data-testid="transcript">
        {!chat.loaded && (
          <p className="empty" role="status" data-testid="messages-loading">
            Loading saved messages…
          </p>
        )}
        {chat.loaded && chat.messages.length === 0 && !pendingHere && (
          <p className="empty" data-testid="empty-transcript">
            New conversation. Ask a coding question to start - the tutor only sees messages from this chat.
          </p>
        )}
        {chat.messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}${m.status === "failed" ? " failed" : ""}`} data-testid={`msg-${m.role}`}>
            <strong>{m.role === "user" ? "You" : "Tutor"}</strong>
            <MessageContent text={m.content} />
            {m.status === "failed" && <small className="failed-note">Not answered - this message was not saved to the conversation history.</small>}
          </div>
        ))}
        {pendingHere && (
          <div className="bubble assistant loading" role="status" data-testid="loading">
            <strong>Tutor</strong>
            <p>Thinking…</p>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {chat.error && (
        <div className="error" role="alert" data-testid="error">
          <span>{chat.error}</span>
          <button type="button" className="link" onClick={onDismissError}>
            Dismiss
          </button>
        </div>
      )}

      <form className="composer" onSubmit={submit}>
        <label htmlFor="prompt" className="sr-only">
          Your question
        </label>
        <textarea
          id="prompt"
          data-testid="prompt"
          placeholder="Ask a coding question (Enter to send, Shift+Enter for a new line)"
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={onKeyDown}
          rows={3}
          maxLength={4000}
        />
        <button type="submit" disabled={!canSend} data-testid="send">
          {pendingHere ? "Sending…" : "Send"}
        </button>
      </form>
    </section>
  );
}
