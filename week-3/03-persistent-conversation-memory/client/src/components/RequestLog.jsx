/** Testing aid: the conversation IDs this tab actually sent (compare with the browser Network tab). */
export default function RequestLog({ requests }) {
  return (
    <details className="request-log" open data-testid="request-log">
      <summary>Requests sent from this tab ({requests.length})</summary>
      {requests.length === 0 ? (
        <p className="muted">No requests yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Request</th>
              <th>conversationId</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {requests.map((r, i) => (
              <tr key={i}>
                <td>{r.at}</td>
                <td>
                  {r.method} {r.path}
                </td>
                <td>
                  <code>{r.conversationId}</code>
                </td>
                <td className={r.status === 200 || r.status === 204 ? "ok" : "bad"}>{r.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}
