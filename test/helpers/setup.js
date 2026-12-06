// Спільне налаштування автотестів.
// Кожен тестовий файл запускається в окремому процесі й отримує власну тимчасову базу
// з тими самими початковими даними, що й npm run db:init. Робоча база data/cinemix.db не змінюється.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinemix-test-'));
process.env.DB_FILE = path.join(dir, 'test.db');
process.env.JWT_SECRET = 'test-secret-for-automated-tests';
process.env.ADMIN_EMAIL = 'admin@cinemix.local';
process.env.ADMIN_PASSWORD = 'Admin12345';

const { initDatabase } = require('../../server/db/init');
initDatabase();

const { db } = require('../../server/db');
const app = require('../../server/app');

// Після завершення процесу прибираємо тимчасову базу
process.on('exit', () => {
  try { db.close(); } catch { /* вже закрита */ }
  fs.rmSync(dir, { recursive: true, force: true });
});

// Облікові записи з початкових даних
const accounts = {
  admin: { login: 'admin', password: 'Admin12345' },
  user: { login: 'alex', password: 'Password123' },
  other: { login: 'shredder', password: 'Password123' },
};

module.exports = { app, db, accounts };
