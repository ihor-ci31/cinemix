// Unit-тести автентифікації та авторизації (server/middleware/auth.js) і хешування паролів.
// Middleware викликаються напряму з імітованими req/res — без HTTP-сервера.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { db } = require('../helpers/setup'); // тимчасова тестова база й JWT_SECRET
const { signToken, requireAuth, requireAdmin } = require('../../server/middleware/auth');

const admin = db.prepare("SELECT id, role FROM users WHERE username = 'admin'").get();
const alex = db.prepare("SELECT id, role FROM users WHERE username = 'alex'").get();

// Імітація запиту Express із заголовком Authorization
function fakeReq(authorization) {
  return { get: (name) => (name === 'Authorization' ? authorization : undefined) };
}

// Викликає middleware і повертає { user, error }
function run(middleware, authorization) {
  const req = fakeReq(authorization);
  let nextCalled = false;
  try {
    middleware(req, {}, () => { nextCalled = true; });
  } catch (error) {
    return { error, nextCalled };
  }
  return { user: req.user, nextCalled };
}

describe('signToken()', () => {
  it('створює JWT з id і роллю користувача, підписаний секретом', () => {
    const token = signToken(alex);
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    assert.equal(payload.sub, alex.id);
    assert.equal(payload.role, 'user');
    assert.ok(payload.exp > payload.iat, 'у токена є термін дії');
  });
});

describe('requireAuth()', () => {
  it('з дійсним токеном пропускає далі й додає req.user', () => {
    const { user, nextCalled } = run(requireAuth, `Bearer ${signToken(alex)}`);
    assert.ok(nextCalled);
    assert.equal(user.username, 'alex');
  });

  it('без заголовка Authorization → 401', () => {
    const { error, nextCalled } = run(requireAuth, undefined);
    assert.equal(error.status, 401);
    assert.equal(nextCalled, false);
  });

  it('токен, підписаний іншим секретом (підробка) → 401', () => {
    const forged = jwt.sign({ sub: admin.id, role: 'admin' }, 'wrong-secret');
    assert.equal(run(requireAuth, `Bearer ${forged}`).error.status, 401);
  });

  it('прострочений токен → 401', () => {
    const expired = jwt.sign({ sub: alex.id, role: 'user', exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET);
    assert.match(run(requireAuth, `Bearer ${expired}`).error.message, /прострочений/);
  });

  it('токен користувача, якого вже немає в базі → 401', () => {
    const ghost = signToken({ id: 99999, role: 'user' });
    assert.equal(run(requireAuth, `Bearer ${ghost}`).error.status, 401);
  });
});

describe('requireAdmin()', () => {
  it('адміністратора пропускає', () => {
    assert.ok(run(requireAdmin, `Bearer ${signToken(admin)}`).nextCalled);
  });

  it('звичайного користувача → 403', () => {
    const { error, nextCalled } = run(requireAdmin, `Bearer ${signToken(alex)}`);
    assert.equal(error.status, 403);
    assert.equal(nextCalled, false);
  });

  it('роль береться з бази, а не з токена: підмінена роль у токені не допомагає', () => {
    // Токен підписаний правильно, але роль у ньому «admin», хоча в базі alex — user
    const token = jwt.sign({ sub: alex.id, role: 'admin' }, process.env.JWT_SECRET);
    assert.equal(run(requireAdmin, `Bearer ${token}`).error.status, 403);
  });
});

describe('Зберігання паролів (bcrypt)', () => {
  it('у базі зберігається bcrypt-хеш, а не пароль', () => {
    const { password_hash } = db.prepare("SELECT password_hash FROM users WHERE username = 'alex'").get();
    assert.match(password_hash, /^\$2[aby]\$10\$/);
    assert.ok(!password_hash.includes('Password123'));
    assert.ok(bcrypt.compareSync('Password123', password_hash));
    assert.equal(bcrypt.compareSync('Password124', password_hash), false);
  });

  it('однаковий пароль дає різні хеші (сіль)', () => {
    assert.notEqual(bcrypt.hashSync('Password123', 4), bcrypt.hashSync('Password123', 4));
  });
});
