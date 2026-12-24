import '@fontsource-variable/instrument-sans';
import { createRoot } from 'react-dom/client';
import { boot } from './store';
import './style.css';
import { App } from './ui/App';

createRoot(document.getElementById('root')!).render(<App />);
void boot();
