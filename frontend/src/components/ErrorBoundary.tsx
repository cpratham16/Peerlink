import { Component, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="wrap card stack" role="alert">
        <h1>PeerLink couldn’t display this page</h1>
        <p>Reload this tab to reconnect. You may need to reselect the original files. Keep your browser storage intact for recovery.</p>
        <button className="primary" onClick={() => window.location.reload()}>Reload tab</button>
      </main>
    );
  }
}
