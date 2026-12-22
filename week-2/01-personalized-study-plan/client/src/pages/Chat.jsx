import React, { useState } from "react";
import { api } from "../services/api.js";

/**
 * Class-3 assistant: each question is sent on its own ({ prompt } -> { response }).
 * The messages shown here live only in this page's state; the server keeps no
 * conversation history (memory is class-4 scope, not part of this assignment).
 */
export default function Chat() {
  const [messages, setMessages] = useState([]),
    [prompt, setPrompt] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");

  async function send(e) {
    e.preventDefault();
    const text = prompt.trim();
    if (!text || busy) return;
    setPrompt("");
    setBusy(true);
    setError("");
    setMessages((m) => [...m, { role: "You", text }]);
    try {
      const data = await api("/ai/chat", "POST", { prompt: text });
      setMessages((m) => [...m, { role: "Assistant", text: data.response }]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>AI study assistant</h1>
      <p>Ask one study question at a time. The assistant does not remember earlier questions.</p>
      <section className="panel chat">
        <div className="messages">
          {messages.length ? (
            messages.map((m, i) => (
              <div className="bubble" key={i}>
                <strong>{m.role}</strong>
                <p>{m.text}</p>
              </div>
            ))
          ) : (
            <p>Ask a study question to get started.</p>
          )}
        </div>
        {busy && <p role="status">Thinking…</p>}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <form onSubmit={send}>
          <label>
            Your question
            <textarea required value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          </label>
          <button disabled={busy || !prompt.trim()}>{busy ? "Sending…" : "Send"}</button>
        </form>
      </section>
    </>
  );
}
