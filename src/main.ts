import '@fontsource/cinzel/latin-700.css';
import '@fontsource/cinzel/latin-900.css';
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import '@fontsource/barlow/latin-800.css';
import './style.css';
import './hud.css';
import { Game } from './game';

const app = document.getElementById('app');
if (app) {
  const game = new Game(app);
  (window as unknown as { __game?: Game }).__game = game;
}
