import { X } from 'lucide-react';
import { dismissError, useStore } from '../store';
import { Home } from './Home';
import { Studio } from './Studio';

export function App() {
  const open = useStore((s) => s.doc !== null);
  const error = useStore((s) => s.error);
  const busy = useStore((s) => s.busy);
  return (
    <>
      {open ? <Studio /> : <Home />}
      {!open && busy && (
        <div className="toast" role="status">
          <i className="spin" aria-hidden="true" />
          {busy.label}
        </div>
      )}
      {error && (
        <div className="toast bad" role="alert">
          <span>{error}</span>
          <button type="button" aria-label="Dismiss" onClick={dismissError}>
            <X size={18} />
          </button>
        </div>
      )}
    </>
  );
}
