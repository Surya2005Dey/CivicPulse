"use client";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="card space-y-3">
      <h1 className="section-title">Something went wrong</h1>
      <p className="muted">If you were uploading a file, try a smaller one. Otherwise try again in a moment.</p>
      <button type="button" className="btn" onClick={() => retry()}>Try again</button>
    </div>
  );
}
