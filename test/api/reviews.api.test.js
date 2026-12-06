// API-тести відгуків і жанрів: CRUD, власник ресурсу, обмеження цілісності
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, accounts } = require('../helpers/setup');

const tokens = {};
before(async () => {
  for (const [key, acc] of Object.entries(accounts)) {
    const res = await request(app).post('/api/auth/login').send(acc).expect(200);
    tokens[key] = `Bearer ${res.body.token}`;
  }
});

// Фільм 2 («Оппенгеймер») — шукаємо фільм, до якого alex ще не писав відгук
async function movieWithoutAlexReview() {
  const { body } = await request(app).get('/api/movies');
  for (const m of body.items) {
    const reviews = (await request(app).get(`/api/movies/${m.id}/reviews`)).body;
    if (!reviews.some((r) => r.user.username === 'alex')) return m.id;
  }
  throw new Error('немає фільму без відгуку alex');
}

describe('Відгуки: повний цикл CRUD', () => {
  let movieId;
  let reviewId;

  it('GET /api/movies/:id/reviews → 200, масив з автором', async () => {
    const res = await request(app).get('/api/movies/1/reviews').expect(200);
    assert.ok(Array.isArray(res.body));
    assert.ok(res.body[0].user.username);
  });

  it('POST без токена → 401', async () => {
    await request(app).post('/api/movies/1/reviews').send({ rating: 8, text: 'Без входу' }).expect(401);
  });

  it('POST → 201, рейтинг фільму перераховується', async () => {
    movieId = await movieWithoutAlexReview();
    const before = (await request(app).get(`/api/movies/${movieId}`)).body.reviews_count;
    const res = await request(app).post(`/api/movies/${movieId}/reviews`).set('Authorization', tokens.user)
      .send({ rating: 10, text: 'Дуже сильний фільм' }).expect(201);
    reviewId = res.body.id;
    assert.equal(res.body.user.username, 'alex');
    const after = (await request(app).get(`/api/movies/${movieId}`)).body.reviews_count;
    assert.equal(after, before + 1);
  });

  it('повторний відгук того ж користувача на той самий фільм → 409', async () => {
    await request(app).post(`/api/movies/${movieId}/reviews`).set('Authorization', tokens.user)
      .send({ rating: 5, text: 'Другий відгук' }).expect(409);
  });

  it('оцінка поза межами 1–10 і короткий текст → 400', async () => {
    const res = await request(app).post(`/api/movies/${movieId}/reviews`).set('Authorization', tokens.other)
      .send({ rating: 15, text: 'ок' }).expect(400);
    assert.ok(res.body.details.rating);
    assert.ok(res.body.details.text);
  });

  it('відгук до неіснуючого фільму → 404', async () => {
    await request(app).post('/api/movies/9999/reviews').set('Authorization', tokens.user)
      .send({ rating: 7, text: 'Нема такого фільму' }).expect(404);
  });

  it('PATCH автором → 200, заповнюється updated_at', async () => {
    const res = await request(app).patch(`/api/reviews/${reviewId}`).set('Authorization', tokens.user)
      .send({ rating: 7 }).expect(200);
    assert.equal(res.body.rating, 7);
    assert.equal(res.body.text, 'Дуже сильний фільм');
    assert.ok(res.body.updated_at);
  });

  it('PATCH чужого відгуку → 403, адміністратором → 200', async () => {
    await request(app).patch(`/api/reviews/${reviewId}`).set('Authorization', tokens.other).send({ rating: 1 }).expect(403);
    await request(app).patch(`/api/reviews/${reviewId}`).set('Authorization', tokens.admin).send({ rating: 6 }).expect(200);
  });

  it('DELETE чужого → 403, автором → 204, потім 404', async () => {
    await request(app).delete(`/api/reviews/${reviewId}`).set('Authorization', tokens.other).expect(403);
    await request(app).delete(`/api/reviews/${reviewId}`).set('Authorization', tokens.user).expect(204);
    await request(app).get(`/api/reviews/${reviewId}`).expect(404);
  });
});

describe('Жанри', () => {
  it('GET /api/genres → 200 з кількістю фільмів', async () => {
    const res = await request(app).get('/api/genres').expect(200);
    assert.equal(res.body.length, 9);
    assert.ok(res.body.every((g) => typeof g.movies_count === 'number'));
  });

  it('створення (201), дублікат (409), видалення порожнього жанру (204)', async () => {
    const created = await request(app).post('/api/genres').set('Authorization', tokens.admin)
      .send({ name: 'Вестерн', slug: 'western' }).expect(201);
    await request(app).post('/api/genres').set('Authorization', tokens.admin)
      .send({ name: 'Вестерн', slug: 'western' }).expect(409);
    await request(app).delete(`/api/genres/${created.body.id}`).set('Authorization', tokens.admin).expect(204);
  });

  it('видалення жанру, до якого прив\'язані фільми → 409 (ON DELETE RESTRICT)', async () => {
    const res = await request(app).delete('/api/genres/1').set('Authorization', tokens.admin).expect(409);
    assert.match(res.body.error, /прив'язано/);
  });

  it('slug з великими літерами → 400', async () => {
    await request(app).post('/api/genres').set('Authorization', tokens.admin)
      .send({ name: 'Нуар', slug: 'Noir' }).expect(400);
  });
});

describe('Статистика та стан сервера', () => {
  it('GET /api/health → 200 { status: ok }', async () => {
    const res = await request(app).get('/api/health').expect(200);
    assert.deepEqual(res.body, { status: 'ok' });
  });

  it('GET /api/stats → 200, лічильники — числа', async () => {
    const res = await request(app).get('/api/stats').expect(200);
    for (const key of ['movies', 'users', 'reviews', 'new_this_month']) assert.equal(typeof res.body[key], 'number');
  });
});
