import { Component, type ReactNode } from "react";

/** Shows a message in place of a blank page when a part of the app fails while drawing. */
export class CrashScreen extends Component<{ children: ReactNode }, { reason: string | null }> {
  override state: { reason: string | null } = { reason: null };

  static getDerivedStateFromError(e: unknown) {
    return { reason: (e instanceof Error ? e.message : String(e)) || "Unknown error" };
  }

  override render() {
    if (this.state.reason === null) return this.props.children;
    return (
      <main role="alert" className="flex h-screen items-center justify-center bg-slate-950 p-6 text-sm text-slate-200">
        <div className="max-w-lg space-y-3 rounded-lg border border-red-800 bg-slate-900 p-5">
          <h1 className="text-base font-semibold text-white">The app has stopped</h1>
          <p>Something in this project could not be shown. Changes since your last save are lost. Your saved files are not changed.</p>
          <p className="break-words font-mono text-xs text-slate-400">{this.state.reason}</p>
          <button type="button" className="rounded bg-sky-700 px-3 py-1.5 font-medium text-white hover:bg-sky-600" onClick={() => window.location.reload()}>
            Reload the app
          </button>
        </div>
      </main>
    );
  }
}
