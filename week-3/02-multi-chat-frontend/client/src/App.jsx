import { useReducer, useState } from "react";
import { chatReducer, createInitialState, isPending, selectActiveChat, selectChatList } from "./state/chatState.js";
import { clearServerConversation, sendChatMessage } from "./api.js";
import ChatSidebar from "./components/ChatSidebar.jsx";
import ChatWindow from "./components/ChatWindow.jsx";
import RequestLog from "./components/RequestLog.jsx";

const newId = () => crypto.randomUUID();

export default function App() {
  // Lazy initializer: the first chat's UUID is created once, not on every render or request.
  const [state, dispatch] = useReducer(chatReducer, undefined, () => createInitialState(newId));
  const [draft, setDraft] = useState("");
  const [requests, setRequests] = useState([]);

  const activeChat = selectActiveChat(state);
  const pending = isPending(state);

  const logRequest = (entry) => setRequests((list) => [{ at: new Date().toLocaleTimeString(), ...entry }, ...list].slice(0, 8));

  function handleNewChat() {
    if (pending) return;
    dispatch({ type: "NEW_CHAT", id: newId() }); // New Chat handler: one new UUID per chat
    setDraft("");
  }

  function handleSelect(id) {
    dispatch({ type: "SELECT_CHAT", id }); // ignored by the reducer while a request is pending
  }

  async function handleSend(text) {
    const prompt = text.trim();
    if (!prompt || pending) return;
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

  function handleDelete(id) {
    if (pending) return;
    dispatch({ type: "DELETE_CHAT", id, replacementId: newId() }); // local only
  }

  async function handleClearServer(id) {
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
            CodeTutor <span>multi-chat</span>
          </h1>
          <p>
            Each chat has its own conversation ID. Chats live only in this browser tab: refreshing the page clears the
            list (no persistence).
          </p>
        </div>
      </header>
      <div className="layout">
        <ChatSidebar
          chats={selectChatList(state)}
          activeId={state.activeId}
          pendingId={state.pendingId}
          onNewChat={handleNewChat}
          onSelect={handleSelect}
          onDelete={handleDelete}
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
            onClearServer={() => handleClearServer(activeChat.id)}
          />
          <RequestLog requests={requests} />
        </main>
      </div>
    </div>
  );
}
