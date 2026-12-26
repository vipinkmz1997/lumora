import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/outfit';
import './styles/app.css';
import App from './App.jsx';

document.documentElement.dataset.platform = window.lumora ? window.lumora.platform : 'web';
createRoot(document.getElementById('root')).render(<App />);
