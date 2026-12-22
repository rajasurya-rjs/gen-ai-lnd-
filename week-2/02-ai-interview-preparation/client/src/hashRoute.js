import { useEffect, useState } from "react";

const PAGES = ["profiles", "practice", "history"];

function parse() {
  const [path, query = ""] = window.location.hash.replace(/^#\/?/, "").split("?");
  const page = PAGES.includes(path) ? path : "profiles";
  const profileId = new URLSearchParams(query).get("profile") || "";
  return { page, profileId };
}

export function navigate(page, profileId) {
  window.location.hash = `#/${page}${profileId ? `?profile=${profileId}` : ""}`;
}

/** Current { page, profileId } from the URL hash; re-renders on hash changes. */
export function useHashRoute() {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const onChange = () => setRoute(parse());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}
