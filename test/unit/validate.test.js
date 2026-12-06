// Unit-тести валідатора вхідних даних (server/validators/validate.js).
// Перевіряють бізнес-правила без HTTP і без бази даних.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { validate, parseId } = require('../../server/validators/validate');
const { HttpError } = require('../../server/middleware/errors');

// Та сама схема, що й для фільму в server/routes/movies.js (скорочена)
const movieSchema = {
  title:        { type: 'string', required: true, minLength: 1, maxLength: 200, label: 'Назва' },
  year:         { type: 'integer', required: true, min: 1888, max: 2036, label: 'Рік' },
  duration_min: { type: 'integer', required: true, min: 1, max: 1000, label: 'Тривалість (хв)' },
  director:     { type: 'string', maxLength: 100, label: 'Режисер' },
  poster_url:   { type: 'url', label: 'Постер (URL)' },
};

// Допоміжна функція: очікуємо HttpError 400 і повертаємо details
function expect400(fn) {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof HttpError, 'очікувалась HttpError');
    assert.equal(err.status, 400);
    return err.details;
  }
  assert.fail('очікувалась помилка валідації');
}

describe('validate(): коректні дані', () => {
  it('повертає очищені дані й обрізає пробіли в рядках', () => {
    const clean = validate({ title: '  Дюна  ', year: 2021, duration_min: 155 }, movieSchema);
    assert.deepEqual(clean, { title: 'Дюна', year: 2021, duration_min: 155 });
  });

  it('перетворює ціле число, передане рядком, на число', () => {
    const clean = validate({ title: 'Дюна', year: '2021', duration_min: '155' }, movieSchema);
    assert.equal(clean.year, 2021);
    assert.equal(typeof clean.duration_min, 'number');
  });

  it('приймає межові значення (рік 1888 і тривалість 1000)', () => {
    const clean = validate({ title: 'A', year: 1888, duration_min: 1000 }, movieSchema);
    assert.equal(clean.year, 1888);
    assert.equal(clean.duration_min, 1000);
  });

  it('явно передане порожнє необов\'язкове поле стає null', () => {
    const clean = validate({ title: 'Дюна', year: 2021, duration_min: 155, director: '' }, movieSchema);
    assert.equal(clean.director, null);
  });
});

describe('validate(): некоректні дані', () => {
  it('відсутні обов\'язкові поля → 400 з повідомленням для кожного поля', () => {
    const details = expect400(() => validate({}, movieSchema));
    assert.deepEqual(Object.keys(details).sort(), ['duration_min', 'title', 'year']);
    assert.match(details.title, /обов'язкове/);
  });

  it('рядок із самих пробілів вважається порожнім', () => {
    const details = expect400(() => validate({ title: '   ', year: 2021, duration_min: 155 }, movieSchema));
    assert.ok(details.title);
  });

  it('значення за межами діапазону → 400 (рік 1887 і 1500)', () => {
    assert.match(expect400(() => validate({ title: 'A', year: 1887, duration_min: 90 }, movieSchema)).year, /не менше 1888/);
    assert.match(expect400(() => validate({ title: 'A', year: 1500, duration_min: 90 }, movieSchema)).year, /не менше 1888/);
  });

  it('неправильний тип: дробове число та текст замість числа', () => {
    const details = expect400(() => validate({ title: 'A', year: 2021.5, duration_min: 'дві години' }, movieSchema));
    assert.match(details.year, /цілим числом/);
    assert.match(details.duration_min, /цілим числом/);
  });

  it('рядок довший за maxLength → 400', () => {
    const details = expect400(() => validate({ title: 'x'.repeat(201), year: 2021, duration_min: 90 }, movieSchema));
    assert.match(details.title, /максимум 200/);
  });

  it('посилання не http(s) → 400', () => {
    const details = expect400(() => validate({ title: 'A', year: 2021, duration_min: 90, poster_url: 'javascript:alert(1)' }, movieSchema));
    assert.ok(details.poster_url);
  });

  it('тіло не є об\'єктом (масив, null) → 400', () => {
    expect400(() => validate([], movieSchema));
    expect400(() => validate(null, movieSchema));
  });
});

describe('validate(): часткове оновлення (PATCH)', () => {
  it('перевіряє лише передані поля', () => {
    assert.deepEqual(validate({ year: 2014 }, movieSchema, { partial: true }), { year: 2014 });
  });

  it('порожнє тіло → 400 «Не передано жодного поля»', () => {
    assert.throws(() => validate({}, movieSchema, { partial: true }), { status: 400, message: /жодного поля/ });
  });

  it('обов\'язкове поле не можна очистити', () => {
    const details = expect400(() => validate({ title: '' }, movieSchema, { partial: true }));
    assert.match(details.title, /не може бути порожнім/);
  });
});

describe('parseId()', () => {
  it('приймає додатне ціле число з рядка', () => {
    assert.equal(parseId('7'), 7);
  });

  for (const bad of ['0', '-1', 'abc', '1.5', '']) {
    it(`відхиляє «${bad}» → 400`, () => {
      assert.throws(() => parseId(bad), { status: 400 });
    });
  }
});
