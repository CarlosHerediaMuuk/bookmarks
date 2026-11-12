import { useEffect, useState } from "react";
import { Bookmarks } from "./Bookmarks";

type Health = { status: string; db: string };

export function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/health")
      .then((res) => res.json() as Promise<Health>)
      .then(setHealth)
      .catch((err: Error) => setError(err.message));
  }, []);

  return (
    <main className="app">
      <header className="app-header">
        <div>
          <h1>Bookmarks</h1>
          <p className="tagline">Keep the links worth coming back to.</p>
        </div>
        {error && (
          <p className="status status-error" role="alert">
            Error: {error}
          </p>
        )}
        {!error && !health && <p className="status">Checking…</p>}
        {health && (
          <p className={health.status === "ok" ? "status status-ok" : "status status-error"}>
            Status: {health.status} (db: {health.db})
          </p>
        )}
      </header>
      <Bookmarks />
    </main>
  );
}
