const express = require('express');
const cors = require('cors');
const path = require('path');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const initSqlJs = require('sql.js');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let db;
const DB_PATH = './data/subscriptions.db';

async function initDatabase() {
  const SQL = await initSqlJs();
  
  if (fs.existsSync(DB_PATH)) {
    const buffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(buffer);
    console.log('📂 База данных загружена из файла');
  } else {
    db = new SQL.Database();
    console.log('🆕 Создана новая база данных');
  }
  
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  
  db.run(`CREATE TABLE IF NOT EXISTS subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    price REAL NOT NULL,
    currency TEXT DEFAULT 'RUB',
    billing_cycle TEXT DEFAULT 'monthly',
    start_date TEXT NOT NULL,
    next_payment_date TEXT NOT NULL,
    category TEXT DEFAULT 'other',
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);
  
  saveDatabase();
  console.log('✅ База данных инициализирована');
}

function saveDatabase() {
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.mkdirSync('./data', { recursive: true });
  fs.writeFileSync(DB_PATH, buffer);
}

function runQuery(sql, params = []) {
  db.run(sql, params);
  saveDatabase();
}

function getQuery(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const results = [];
  while (stmt.step()) {
    results.push(stmt.getAsObject());
  }
  stmt.free();
  return results;
}

function getOne(sql, params = []) {
  const results = getQuery(sql, params);
  return results[0] || null;
}

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Требуется авторизация' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Недействительный токен' });
    req.user = user;
    next();
  });
}

let exchangeRatesCache = { RUB: 1, USD: 90, EUR: 98 };
let lastRateUpdate = 0;

async function getExchangeRates() {
  const now = Date.now();
  if (now - lastRateUpdate < 3600000) return exchangeRatesCache;
  try {
    const response = await fetch('https://open.er-api.com/v6/latest/USD');
    const data = await response.json();
    if (data.result === 'success') {
      const rates = data.rates;
      exchangeRatesCache = { RUB: 1, USD: rates.RUB, EUR: rates.RUB / rates.EUR };
      lastRateUpdate = now;
    }
  } catch (error) {
    console.error('Ошибка получения курсов:', error.message);
  }
  return exchangeRatesCache;
}

app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email и пароль обязательны' });
    if (getOne('SELECT * FROM users WHERE email = ?', [email])) {
      return res.status(400).json({ error: 'Пользователь уже существует' });
    }
    const hashedPassword = await bcrypt.hash(password, 10);
    runQuery('INSERT INTO users (email, password) VALUES (?, ?)', [email, hashedPassword]);
    const user = getOne('SELECT * FROM users WHERE email = ?', [email]);
    const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user: { id: user.id, email: user.email } });
  } catch (error) {
    console.error('Ошибка регистрации:', error);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email и пароль обязательны' });
    const user = getOne('SELECT * FROM users WHERE email = ?', [email]);
    if (!user) return res.status(401).json({ error: 'Неверный email или пароль' });
    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) return res.status(401).json({ error: 'Неверный email или пароль' });
    const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user.id, email: user.email } });
  } catch (error) {
    console.error('Ошибка входа:', error);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

app.get('/api/exchange-rates', async (req, res) => {
  res.json(await getExchangeRates());
});

app.get('/api/subscriptions', authenticateToken, (req, res) => {
  res.json(getQuery('SELECT * FROM subscriptions WHERE user_id = ? ORDER BY next_payment_date ASC', [req.user.id]));
});

app.post('/api/subscriptions', authenticateToken, (req, res) => {
  const { name, price, currency, billing_cycle, start_date, category } = req.body;
  const startDate = new Date(start_date);
  const nextPayment = new Date(startDate);
  if (billing_cycle === 'weekly') nextPayment.setDate(nextPayment.getDate() + 7);
  else if (billing_cycle === 'yearly') nextPayment.setFullYear(nextPayment.getFullYear() + 1);
  else nextPayment.setMonth(nextPayment.getMonth() + 1);
  const nextPaymentStr = nextPayment.toISOString().split('T')[0];
  runQuery(`INSERT INTO subscriptions (user_id, name, price, currency, billing_cycle, start_date, next_payment_date, category)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.user.id, name, price, currency || 'RUB', billing_cycle || 'monthly', start_date, nextPaymentStr, category || 'other']);
  const newSub = getOne('SELECT * FROM subscriptions WHERE id = (SELECT last_insert_rowid())');
  res.status(201).json(newSub);
});

app.put('/api/subscriptions/:id', authenticateToken, (req, res) => {
  const { id } = req.params;
  const { name, price, currency, billing_cycle, start_date, category } = req.body;
  if (!getOne('SELECT * FROM subscriptions WHERE id = ? AND user_id = ?', [id, req.user.id])) {
    return res.status(404).json({ error: 'Подписка не найдена' });
  }
  const startDate = new Date(start_date);
  const nextPayment = new Date(startDate);
  if (billing_cycle === 'weekly') nextPayment.setDate(nextPayment.getDate() + 7);
  else if (billing_cycle === 'yearly') nextPayment.setFullYear(nextPayment.getFullYear() + 1);
  else nextPayment.setMonth(nextPayment.getMonth() + 1);
  const nextPaymentStr = nextPayment.toISOString().split('T')[0];
  runQuery(`UPDATE subscriptions SET name=?, price=?, currency=?, billing_cycle=?, start_date=?, next_payment_date=?, category=?
    WHERE id=? AND user_id=?`,
    [name, price, currency, billing_cycle, start_date, nextPaymentStr, category, id, req.user.id]);
  res.json(getOne('SELECT * FROM subscriptions WHERE id = ?', [id]));
});

app.delete('/api/subscriptions/:id', authenticateToken, (req, res) => {
  const { id } = req.params;
  runQuery('DELETE FROM subscriptions WHERE id = ? AND user_id = ?', [id, req.user.id]);
  res.status(204).send();
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

initDatabase().then(() => {
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    getExchangeRates();
  });
}).catch(err => {
  console.error('Ошибка инициализации БД:', err);
  process.exit(1);
});