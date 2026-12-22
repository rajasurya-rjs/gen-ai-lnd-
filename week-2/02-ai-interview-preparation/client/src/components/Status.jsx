import React from "react";

export function ErrorBanner({ message, details, onRetry }) {
  return (
    <div role="alert" className="error">
      <strong>{message}</strong>
      {details?.length > 0 && (
        <ul>
          {details.map((d, i) => (
            <li key={i}>
              <code>{d.field}</code>: {d.message}
            </li>
          ))}
        </ul>
      )}
      {onRetry && (
        <button type="button" className="secondary" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function Loading({ children }) {
  return (
    <p role="status" className="loading">
      <span className="spinner" aria-hidden="true" />
      {children}
    </p>
  );
}

export function ProfileSelect({ profiles, value, onChange, label = "Profile" }) {
  return (
    <label className="profile-select">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Select a saved profile...</option>
        {profiles.map((p) => (
          <option key={p._id} value={p._id}>
            {p.role} ({p.experienceLevel}) - {p.topics.join(", ")}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ProfileSummary({ profile }) {
  return (
    <div className="profile-summary">
      <span className={`level level-${profile.experienceLevel.toLowerCase()}`}>{profile.experienceLevel}</span>
      <strong>{profile.role}</strong>
      <span className="topics">
        {profile.topics.map((t) => (
          <span key={t} className="chip">
            {t}
          </span>
        ))}
      </span>
    </div>
  );
}
