import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

(window as { __SLING_RING_MOUNTED__?: boolean }).__SLING_RING_MOUNTED__ = true;

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="w-screen h-screen bg-[#050609] text-stone-200 flex items-center justify-center p-6">
          <div className="max-w-md rounded-xl border border-stone-700/70 bg-stone-950/90 p-5 text-sm space-y-2">
            <h1 className="text-amber-300 font-semibold text-base">Unable to start 3D scene</h1>
            <p className="text-stone-400 text-xs leading-relaxed">
              {this.state.error.message || 'WebGL or graphics initialization failed in this browser.'}
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);
