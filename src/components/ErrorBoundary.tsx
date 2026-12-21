import React, { Component, ReactNode } from 'react';
import { ShieldAlert, RotateCcw } from './PaksapIcons';

interface Props { children: ReactNode; }
interface State { hasError: boolean; }
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };
  // Never display raw exception strings: they may contain account data,
  // database paths or other diagnostic details.
  static getDerivedStateFromError(): State { return { hasError: true }; }
  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-[var(--ps-canvas)] p-4 text-[var(--ps-text)]">
        <section role="alert" className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--ps-line)] bg-[var(--ps-surface)] p-6">
          <div className="flex items-center gap-3">
            <ShieldAlert className="w-6 h-6 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
            <h1 className="text-lg font-semibold">Paksap needs to recover</h1>
          </div>
          <p className="text-sm leading-relaxed text-[var(--ps-muted)]">Something prevented this screen from opening. Try again, or reload the app. Neither action clears your saved device data.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => this.setState({ hasError: false })}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[var(--ps-primary)] px-4 text-sm font-semibold text-[var(--ps-on-primary)] hover:bg-[var(--ps-primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ps-accent)]">
              <RotateCcw className="w-4 h-4" aria-hidden="true" /> Try again
            </button>
            <button type="button" onClick={() => window.location.reload()}
              className="min-h-11 rounded-xl border border-[var(--ps-line)] px-4 text-sm font-semibold hover:bg-[var(--ps-control)] focus-visible:outline-2 focus-visible:outline-[var(--ps-accent)]">
              Reload app
            </button>
          </div>
        </section>
      </main>
    );
  }
}
