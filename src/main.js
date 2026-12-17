import { Game } from './game.js';
import { Keyboard } from './input.js';

const params = new URLSearchParams(location.search);
await document.fonts.load('700 40px "Shantell Sans"').catch(() => {});
const game = new Game(document.getElementById('view'), { quality: params.get('q') || 'medium' });
game.loadCourse(params.get('course') || 'OWL-482');
const me = game.addLocal({ name: 'you', color: 0, stance: 'regular', realism: 1 });
if (params.get('auto')) {
  const { Bot } = await import('./engine/bot.js');
  me.bot = new Bot(me.rider, { weave: 5, style: 0.8, rng: Math.random, popKickers: true, tricks: true });
}
if (params.get('at')) { const s = +params.get('at'); me.rider.spawn(s, 0, game.course.speedAtS(s) * 0.8); }
if (params.get('bots')) game.setBots(+params.get('bots'));
game.start(new Keyboard());
window.__sidecut = game;
