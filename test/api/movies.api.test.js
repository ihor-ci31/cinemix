// API-тести фільмів: читання, пошук, CRUD з правами доступу, коди помилок
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, db, accounts } = require('../helpers/setup');

let adminToken;
let userToken;

async function login({ login, password }) {
  const res = await request(app).post('/api/auth/login').send({ login, password }).expect(200);
  return res.body.token;
}

const interstellar = {
  title: 'Інтерстеллар',
  original_title: 'Interstellar',
  year: 2014,
  duration_min: 169,
  country: 'США',
  director: 'Крістофер Нолан',
  genre_id: 1,
};

before(async () => {
  adminToken = await login(accounts.admin);
  userToken = await login(accounts.user);
});

describe('GET /api/movies', () => {
  it('200: список із пагінацією та структурою кожного фільму', async () => {
    const res = await request(app).get('/api/movies').expect(200).expect('Content-Type', /json/);
    assert.equal(res.body.total, 6);
    assert.equal(res.body.items.length, 6);
    const movie = res.body.items[0];
    for (const key of ['id', 'title', 'year', 'duration_min', 'rating', 'reviews_count', 'genre']) {
      assert.ok(key in movie, `є поле ${key}`);
    }
    assert.deepEqual(Object.keys(movie.genre).sort(), ['id', 'name', 'slug']);
  });

  it('фільтр за жанром і пошук кирилицею без урахування регістру', async () => {
    const drama = await request(app).get('/api/movies?genre=drama').expect(200);
    assert.ok(drama.body.items.every((m) => m.genre.slug === 'drama'));

    const byDirector = await request(app).get('/api/movies').query({ q: 'НОЛАН' }).expect(200);
    assert.deepEqual(byDirector.body.items.map((m) => m.title), ['Оппенгеймер']);

    const byActor = await request(app).get('/api/movies').query({ q: 'шаламе' }).expect(200);
    assert.equal(byActor.body.total, 1);
  });

  it('сортування за рейтингом: від більшого до меншого, фільми без оцінок у кінці', async () => {
    const { body } = await request(app).get('/api/movies?sort=rating').expect(200);
    const ratings = body.items.map((m) => m.rating);
    const rated = ratings.filter((r) => r !== null);
    assert.deepEqual(rated, [...rated].sort((a, b) => b - a));
    assert.ok(ratings.indexOf(null) === -1 || ratings.slice(ratings.indexOf(null)).every((r) => r === null));
  });

  it('400: неприпустимі параметри sort і limit', async () => {
    await request(app).get('/api/movies?sort=abc').expect(400);
    await request(app).get('/api/movies?limit=0').expect(400);
    await request(app).get('/api/movies?limit=abc').expect(400);
  });
});

describe('GET /api/movies/:id', () => {
  it('200: фільм з акторським складом і рейтингом, обчисленим із відгуків', async () => {
    const res = await request(app).get('/api/movies/1').expect(200);
    assert.ok(Array.isArray(res.body.cast) && res.body.cast.length > 0);
    const { avg } = db.prepare('SELECT ROUND(AVG(rating), 1) AS avg FROM reviews WHERE movie_id = 1').get();
    assert.equal(res.body.rating, avg);
  });

  it('404: фільму не існує; 400: id не є числом', async () => {
    const res = await request(app).get('/api/movies/9999').expect(404);
    assert.match(res.body.error, /не знайдено/);
    await request(app).get('/api/movies/abc').expect(400);
  });
});

describe('Зміна фільмів: права доступу', () => {
  it('401: створення без токена', async () => {
    await request(app).post('/api/movies').send(interstellar).expect(401);
  });

  it('403: створення звичайним користувачем', async () => {
    await request(app).post('/api/movies').set('Authorization', `Bearer ${userToken}`).send(interstellar).expect(403);
  });

  it('400: адміністратор надсилає некоректні дані — помилки по кожному полю, нічого не збережено', async () => {
    const before = db.prepare('SELECT COUNT(*) AS n FROM movies').get().n;
    const res = await request(app).post('/api/movies').set('Authorization', `Bearer ${adminToken}`)
      .send({ title: '', year: 1500, duration_min: 'дві години', genre_id: 1 }).expect(400);
    assert.deepEqual(Object.keys(res.body.details).sort(), ['duration_min', 'title', 'year']);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM movies').get().n, before);
  });

  it('400: неіснуючий жанр', async () => {
    const res = await request(app).post('/api/movies').set('Authorization', `Bearer ${adminToken}`)
      .send({ ...interstellar, genre_id: 999 }).expect(400);
    assert.ok(res.body.details.genre_id);
  });
});

describe('Повний цикл CRUD фільму (admin)', () => {
  let id;
  const auth = () => ({ Authorization: `Bearer ${adminToken}` });

  it('POST → 201 і заголовок Location', async () => {
    const res = await request(app).post('/api/movies').set(auth()).send(interstellar).expect(201);
    id = res.body.id;
    assert.equal(res.headers.location, `/api/movies/${id}`);
    assert.equal(res.body.title, 'Інтерстеллар');
    assert.equal(res.body.rating, null);
  });

  it('PATCH → 200, змінює лише передане поле', async () => {
    const res = await request(app).patch(`/api/movies/${id}`).set(auth()).send({ duration_min: 170 }).expect(200);
    assert.equal(res.body.duration_min, 170);
    assert.equal(res.body.director, 'Крістофер Нолан');
  });

  it('PUT → 200, повна заміна очищує не передані необов\'язкові поля', async () => {
    const res = await request(app).put(`/api/movies/${id}`).set(auth())
      .send({ title: 'Інтерстеллар', year: 2014, duration_min: 169, genre_id: 1 }).expect(200);
    assert.equal(res.body.director, null);
  });

  it('PUT без обов\'язкових полів → 400', async () => {
    await request(app).put(`/api/movies/${id}`).set(auth()).send({ title: 'Лише назва' }).expect(400);
  });

  it('DELETE → 204 разом із відгуками (каскад), повторне читання → 404', async () => {
    const userRes = await request(app).post(`/api/movies/${id}/reviews`).set('Authorization', `Bearer ${userToken}`)
      .send({ rating: 9, text: 'Відгук, що має зникнути' }).expect(201);

    await request(app).delete(`/api/movies/${id}`).set(auth()).expect(204);
    await request(app).get(`/api/movies/${id}`).expect(404);
    await request(app).get(`/api/reviews/${userRes.body.id}`).expect(404);
  });
});

describe('Загальні помилки запиту', () => {
  it('400: синтаксично некоректний JSON', async () => {
    const res = await request(app).post('/api/auth/login')
      .set('Content-Type', 'application/json').send('{"login": "alex",').expect(400);
    assert.match(res.body.error, /JSON/);
  });

  it('404: невідомий маршрут API у форматі JSON', async () => {
    const res = await request(app).get('/api/unknown').expect(404).expect('Content-Type', /json/);
    assert.ok(res.body.error);
  });

  it('413: занадто велике тіло запиту (понад 100 КБ), а не 500', async () => {
    const res = await request(app).post('/api/movies').set('Authorization', `Bearer ${adminToken}`)
      .send({ ...interstellar, description: 'x'.repeat(200 * 1024) });
    assert.equal(res.status, 413);
    assert.ok(res.body.error);
  });
});
