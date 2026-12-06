// Unit-тести обробника помилок (server/middleware/errors.js):
// єдиний формат { error, details? } і правильні статус-коди.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { HttpError, notFound, errorHandler } = require('../../server/middleware/errors');

// Імітація відповіді Express, що запам'ятовує статус і тіло
function fakeRes() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function handle(err) {
  const res = fakeRes();
  errorHandler(err, { method: 'GET', originalUrl: '/api/x' }, res, () => {});
  return res;
}

describe('errorHandler()', () => {
  it('HttpError → його статус, повідомлення та details', () => {
    const res = handle(new HttpError(400, 'Помилка валідації', { year: 'Поле «Рік» має бути не менше 1888' }));
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.body, { error: 'Помилка валідації', details: { year: 'Поле «Рік» має бути не менше 1888' } });
  });

  it('HttpError без details → у відповіді немає поля details', () => {
    const res = handle(new HttpError(404, 'Фільм з id=9 не знайдено'));
    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.body, { error: 'Фільм з id=9 не знайдено' });
  });

  it('некоректний JSON у тілі запиту → 400', () => {
    const res = handle(Object.assign(new SyntaxError('Unexpected token'), { type: 'entity.parse.failed', status: 400 }));
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /JSON/);
  });

  it('занадто велике тіло запиту → 413 (регресія BUG-001)', () => {
    const res = handle(Object.assign(new Error('request entity too large'), { type: 'entity.too.large', status: 413, expose: true }));
    assert.equal(res.statusCode, 413);
    assert.match(res.body.error, /занадто великий/);
  });

  it('інша помилка клієнта під час розбору тіла (415) → свій статус, а не 500', () => {
    const res = handle(Object.assign(new Error('unsupported charset'), { type: 'charset.unsupported', status: 415, expose: true }));
    assert.equal(res.statusCode, 415);
  });

  it('порушення обмеження SQLite (UNIQUE) → 409', () => {
    const res = handle(Object.assign(new Error('UNIQUE constraint failed: genres.slug'), { code: 'ERR_SQLITE_ERROR' }));
    assert.equal(res.statusCode, 409);
  });

  it('непередбачена помилка → 500 без подробиць для клієнта', (t) => {
    t.mock.method(console, 'error', () => {}); // не засмічуємо вивід тестів
    const res = handle(new Error('secret internal details'));
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error, 'Внутрішня помилка сервера');
    assert.ok(!JSON.stringify(res.body).includes('secret'));
  });
});

describe('notFound()', () => {
  it('невідомий маршрут API → 404 з методом і адресою', () => {
    const res = fakeRes();
    notFound({ method: 'GET', originalUrl: '/api/nope' }, res);
    assert.equal(res.statusCode, 404);
    assert.match(res.body.error, /GET \/api\/nope/);
  });
});
