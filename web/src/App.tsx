import { useEffect, useState } from "react";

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
    <main>
      <h1>Server health</h1>
      {error && <p role="alert">Error: {error}</p>}
      {!error && !health && <p>Checking…</p>}
      {health && (
        <p>
          Status: {health.status} (db: {health.db})
        </p>
      )}
    </main>
  );
}
