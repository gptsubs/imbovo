import test from 'node:test';
import assert from 'node:assert/strict';
import { createBrawlInventory, brawlInventory } from '../gordstore.mjs';

const item = { id: 2, category_id: 1, name: 'x1 Brawl Pass', price_minor: 30000, available_quantity: 0,
  currency: 'RUB', description: '<i>Brawl Pass Plus</i> шанс отката(около 5-8%)', note: 'private' };
const catalog = { categories: [{ id: 1, name: 'Brawl Stars' }], items: [item,
  { ...item, id: 26, name: '33', available_quantity: 6, description: 'прошу у вас код' }] };

test('Остатки с другого зеркала и дубли не считаются подтверждёнными', () => {
  const items = brawlInventory(catalog);
  assert.equal(items.length, 11);
  assert.equal(items[0].stock, 0);
  assert.equal(items[0].cost, 300);
  assert.ok(items[0].mismatch && items[0].warning);
  assert.ok(items.find(x => x.pkg === 'g33').login);
  assert.ok(items.find(x => x.pkg === 'bp_plus').unknown);
  assert.throws(() => brawlInventory({ ...catalog, categories: [] }));
  for (const other of [{ currency: 'USD' }, { category_id: 9 }, { name: 'other' }, { available_quantity: -1 }, { price_minor: 0 }]) {
    assert.ok(brawlInventory({ ...catalog, items: [{ ...item, ...other }] })[0].unknown);
  }
  assert.ok(brawlInventory({ ...catalog, items: [item, item] })[0].unknown);
});

test('Для проверки GordStore нужен только один GET. Данные API, текст и ключ не попадают в ответ', async () => {
  const calls = [];
  const read = createBrawlInventory('secret', async (url, opts) => {
    calls.push(url);
    assert.equal(opts.method, 'GET');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.body, undefined);
    return Response.json(catalog);
  });
  const [a, b] = await Promise.all([read(), read()]);
  assert.equal(calls.length, 1);
  assert.deepEqual(a, b);
  assert.equal(a.items.length, 11);
  assert.doesNotMatch(JSON.stringify(a), /private|description|secret|прошу/);
  assert.equal(await createBrawlInventory(null)(), null);
  const error = await createBrawlInventory('secret', async () => { throw Error('secret'); })();
  assert.ok(error.error);
  assert.doesNotMatch(JSON.stringify(error), /secret/);
});
