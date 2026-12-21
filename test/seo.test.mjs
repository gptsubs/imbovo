import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderLanding } from '../seo.mjs';

test('В исходном HTML есть все доступные товары и цены, включая позиции после двенадцатой', () => {
  const catalog = JSON.parse(readFileSync(new URL('../public/catalog.json', import.meta.url)));
  const game = catalog.games.find(g => g.id === 'roblox');
  const available = Array.from({ length: 18 }, (_, i) => ({ id: 'p' + i, title: 'Пакет ' + (i + 1), price: 100 + i }));
  game.packages = [
    ...available.slice(0, 12),
    { id: 'gone', title: 'Закончился', price: 200, soldOut: true },
    { id: 'empty', title: 'Без цены', price: 0 },
    ...available.slice(12),
  ];
  const page = renderLanding('<!--seo-->', { catalog, game, base: 'https://test.vaigame.com' });
  const table = page.match(/<table class="seo-prices"><tbody>(.*?)<\/tbody><\/table>/s)[1];
  assert.equal(table, available.map(p => `<tr><td>${p.title}</td><td>${p.price} ₽</td></tr>`).join(''));
  assert.doesNotMatch(page, /seo-more/);
});
