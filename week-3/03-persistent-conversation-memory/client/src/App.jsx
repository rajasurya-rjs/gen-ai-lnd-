import { useEffect, useReducer, useState } from "react";
import { chatReducer, createInitialState, isPending, selectActiveChat, selectChatList } from "./state/chatState.js";
import { clearServerConversation, getConversationMessages, listConversations, sendChatMessage } from "./api.js";
import ChatSidebar from "./components/ChatSidebar.jsx";
import ChatWindow from "./components/ChatWindow.jsx";
import RequestLog from "./components/RequestLog.jsx";

const newId = () => crypto.randomUUID();

export default function App() {
  // Lazy initializer: one local chat with a fresh UUID until the saved list arrives.
  const [state, dispatch] = useReducer(chatReducer, undefined, () => createInitialState(newId));
  const [draft, setDraft] = useState("");
  const [requests, setRequests] = useState([]);

  const activeChat = selectActiveChat(state);
  const pending = isPending(state);
  const logRequest = (entry) => setRequests((list) => [{ at: new Date().toLocaleTimeString(), ...entry }, ...list].slice(0, 10));

  // 1. On page load: GET /api/conversations (saved chats reopen after a refresh).
  useEffect(() => {
    let cancelled = false;
    listConversations()
      .then((conversations) => {
        if (cancelled) return;
        logRequest({ method: "GET", path: "/api/conversations", conversationId: `${conversations.length} saved`, status: 200 });
        dispatch({ type: "HISTORY_LOADED", conversations });
      })
      .catch((err) => {
        if (cancelled) return;
        logRequest({ method: "GET", path: "/api/conversations", conversationId: "-", status: err.status || "network error" });
        dispatch({ type: "HISTORY_FAILED", error: err.message });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 2. When a saved chat is opened for the first time: GET /api/conversations/:id/messages.
  const needsLoad = activeChat && !activeChat.loaded && !activeChat.error ? activeChat.id : null;
  useEffect(() => {
    if (!needsLoad) return;
    let cancelled = false;
    getConversationMessages(needsLoad)
      .then((messages) => {
        logRequest({ method: "GET", path: "/api/conversations/:id/messages", conversationId: needsLoad, status: 200 });
        if (!cancelled) dispatch({ type: "MESSAGES_LOADED", id: needsLoad, messages });
      })
      .catch((err) => {
        logRequest({ method: "GET", path: "/api/conversations/:id/messages", conversationId: needsLoad, status: err.status || "network error" });
        if (!cancelled) dispatch({ type: "MESSAGES_FAILED", id: needsLoad, error: err.message, notFound: err.status === 404 });
      });
    return () => {
      cancelled = true;
    };
  }, [needsLoad]);

  function handleNewChat() {
    if (pending) return;
    dispatch({ type: "NEW_CHAT", id: newId() });
    setDraft("");
  }

  async function handleSend(text) {
    const prompt = text.trim();
    if (!prompt || pending || !activeChat.loaded) return;
    const originId = state.activeId; // captured BEFORE awaiting; the reply is routed to this chat
    dispatch({ type: "SEND_START", id: originId, text: prompt });
    setDraft("");
    try {
      const response = await sendChatMessage({ conversationId: originId, prompt });
      logRequest({ method: "POST", path: "/api/tutor/chat", conversationId: originId, status: 200 });
      dispatch({ type: "SEND_SUCCESS", id: originId, response });
    } catch (err) {
      logRequest({ method: "POST", path: "/api/tutor/chat", conversationId: originId, status: err.status || "network error" });
      dispatch({ type: "SEND_FAILURE", id: originId, error: err.message });
    }
  }

  async function handleDeleteFromDatabase(id) {
    if (pending) return;
    try {
      await clearServerConversation(id);
      logRequest({ method: "DELETE", path: "/api/tutor/conversations/:id", conversationId: id, status: 204 });
      dispatch({ type: "CLEAR_CHAT", id });
    } catch (err) {
      logRequest({ method: "DELETE", path: "/api/tutor/conversations/:id", conversationId: id, status: err.status || "network error" });
      dispatch({ type: "SEND_FAILURE", id, error: err.message });
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <h1>
            CodeTutor <span>saved chats</span>
          </h1>
          <p>
            Conversations are stored in MongoDB by the server. Refresh the page and they reopen from GET /api/conversations.
            Conversation IDs are not accounts: this classroom app has no login, so every saved chat is listed.
          </p>
        </div>
      </header>
      <div className="layout">
        <ChatSidebar
          chats={selectChatList(state)}
          activeId={state.activeId}
          pendingId={state.pendingId}
          listStatus={state.listStatus}
          listError={state.listError}
          onNewChat={handleNewChat}
          onSelect={(id) => dispatch({ type: "SELECT_CHAT", id })}
          onDelete={(id) => dispatch({ type: "DELETE_CHAT", id, replacementId: newId() })}
        />
        <main className="main">
          <ChatWindow
            chat={activeChat}
            pending={pending}
            pendingHere={state.pendingId === activeChat.id}
            draft={draft}
            onDraftChange={setDraft}
            onSend={handleSend}
            onDismissError={() => dispatch({ type: "DISMISS_ERROR", id: activeChat.id })}
            onClearServer={() => handleDeleteFromDatabase(activeChat.id)}
          />
          <RequestLog requests={requests} />
        </main>
      </div>
    </div>
  );
}
