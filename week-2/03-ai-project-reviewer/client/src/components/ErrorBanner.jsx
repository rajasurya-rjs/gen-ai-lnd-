/** Shows an API error with its HTTP status and any field-level details. */
export default function ErrorBanner({ error, onDismiss }) {
  if (!error) return null;
  return (
    <div className="error-banner" role="alert">
      <div>
        <strong>{error.status ? `HTTP ${error.status}: ` : ""}</strong>
        {error.message}
        {Array.isArray(error.details) && error.details.length > 0 && (
          <ul>
            {error.details.map((d, i) => (
              <li key={i}>
                <code>{d.field}</code>: {d.message}
              </li>
            ))}
          </ul>
        )}
      </div>
      {onDismiss && (
        <button type="button" className="btn ghost small" onClick={onDismiss} aria-label="Dismiss error">
          Dismiss
        </button>
      )}
    </div>
  );
}
