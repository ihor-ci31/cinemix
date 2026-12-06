// API-тести автентифікації: /api/auth/register, /api/auth/login, /api/auth/me
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, db } = require('../helpers/setup');

const newUser = {
  name: 'Тестовий',
  username: 'qa_tester',
  email: 'qa@example.com',
  password: 'Password123',
  genre: 'scifi',
  terms: true,
};

describe('POST /api/auth/register', () => {
  it('201: створює користувача, повертає токен і дані без пароля', async () => {
    const res = await request(app).post('/api/auth/register').send(newUser).expect(201);
    assert.ok(res.body.token);
    assert.equal(res.body.user.username, 'qa_tester');
    assert.equal(res.body.user.role, 'user');
    assert.deepEqual(res.body.user.favorite_genre.slug, 'scifi');
    assert.equal(res.body.user.password, undefined);
    assert.equal(res.body.user.password_hash, undefined);

    const row = db.prepare('SELECT password_hash FROM users WHERE username = ?').get('qa_tester');
    assert.match(row.password_hash, /^\$2[aby]\$10\$/, 'пароль збережено як bcrypt-хеш');
  });

  it('409: нікнейм уже зайнятий (без урахування регістру)', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ ...newUser, username: 'ALEX', email: 'other@example.com' }).expect(409);
    assert.ok(res.body.details.username);
  });

  it('400: порожнє тіло — помилка для кожного обов\'язкового поля', async () => {
    const res = await request(app).post('/api/auth/register').send({}).expect(400);
    for (const field of ['name', 'username', 'email', 'password', 'terms']) {
      assert.ok(res.body.details[field], `є помилка для ${field}`);
    }
  });

  it('400: некоректні значення (email, короткий пароль, кирилиця в нікнеймі, без згоди)', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ ...newUser, username: 'тест', email: 'not-an-email', password: '123', terms: false }).expect(400);
    assert.ok(res.body.details.username);
    assert.ok(res.body.details.email);
    assert.ok(res.body.details.password);
  });

  it('400: невідомий жанр', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ ...newUser, username: 'qa_genre', email: 'g@example.com', genre: 'western' }).expect(400);
    assert.ok(res.body.details.genre);
  });

  it('400: пароль довший за 72 байти (bcrypt обрізав би його)', async () => {
    // 40 кириличних символів = 80 байтів у UTF-8, але лише 40 символів
    const res = await request(app).post('/api/auth/register')
      .send({ ...newUser, username: 'qa_long', email: 'long@example.com', password: 'п'.repeat(40) }).expect(400);
    assert.ok(res.body.details.password);
  });

  it('201: пароль рівно 72 байти (36 кириличних літер) приймається — межове значення', async () => {
    await request(app).post('/api/auth/register')
      .send({ ...newUser, username: 'qa_edge', email: 'edge@example.com', password: 'п'.repeat(36) }).expect(201);
    await request(app).post('/api/auth/login').send({ login: 'qa_edge', password: 'п'.repeat(36) }).expect(200);
  });
});

describe('POST /api/auth/login', () => {
  it('200: вхід за нікнеймом повертає токен', async () => {
    const res = await request(app).post('/api/auth/login').send({ login: 'alex', password: 'Password123' }).expect(200);
    assert.ok(res.body.token);
    assert.equal(res.body.user.username, 'alex');
  });

  it('200: вхід за email у будь-якому регістрі', async () => {
    await request(app).post('/api/auth/login').send({ login: 'ALEX@example.com', password: 'Password123' }).expect(200);
  });

  it('401: невірний пароль і неіснуючий користувач дають однакову відповідь', async () => {
    const wrongPass = await request(app).post('/api/auth/login').send({ login: 'alex', password: 'wrong-pass' }).expect(401);
    const noUser = await request(app).post('/api/auth/login').send({ login: 'nobody', password: 'wrong-pass' }).expect(401);
    assert.equal(wrongPass.body.error, noUser.body.error);
  });

  it('400: без пароля', async () => {
    await request(app).post('/api/auth/login').send({ login: 'alex' }).expect(400);
  });
});

describe('GET /api/auth/me', () => {
  it('200 з токеном, 401 без токена і з пошкодженим токеном', async () => {
    const { body } = await request(app).post('/api/auth/login').send({ login: 'alex', password: 'Password123' });
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${body.token}`).expect(200);
    assert.equal(me.body.username, 'alex');

    await request(app).get('/api/auth/me').expect(401);
    await request(app).get('/api/auth/me').set('Authorization', 'Bearer abc.def.ghi').expect(401);
  });
});
