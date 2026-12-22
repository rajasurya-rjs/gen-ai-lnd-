import { splitCodeBlocks } from "../state/format.js";

/** Renders plain text with fenced ``` code blocks as <pre>. No HTML from the model is ever injected. */
export default function MessageContent({ text }) {
  return (
    <div className="content">
      {splitCodeBlocks(text).map((part, i) =>
        part.type === "code" ? (
          <pre key={i}>
            <code>{part.text}</code>
          </pre>
        ) : (
          <p key={i}>{part.text}</p>
        )
      )}
    </div>
  );
}
