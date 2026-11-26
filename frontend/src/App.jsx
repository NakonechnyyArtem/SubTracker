import { useEffect, useState, useMemo } from 'react';
import Auth from './Auth';
import './App.css';

const emptyForm = {
  name: '',
  price: '',
  currency: 'RUB',
  billing_cycle: 'monthly',
  start_date: '',
  category: 'entertainment',
};

const categoryLabels = {
  entertainment: 'Развлечения',
  work: 'Работа',
  health: 'Здоровье',
  education: 'Образование',
  other: 'Другое',
};

const currencySymbols = {
  RUB: '₽',
  USD: '$',
  EUR: '€',
};

const cycleLabels = {
  weekly: 'нед',
  monthly: 'мес',
  yearly: 'год',
};

function toMonthly(price, cycle) {
  const p = Number(price) || 0;
  if (cycle === 'weekly') return p * (52 / 12);
  if (cycle === 'yearly') return p / 12;
  return p;
}

function daysUntil(dateStr) {
  if (!dateStr) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(dateStr);
  const diff = Math.ceil((target - today) / (1000 * 60 * 60 * 24));
  return diff;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [subs, setSubs] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exchangeRates, setExchangeRates] = useState({ RUB: 1, USD: 90, EUR: 98 });
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState('all');
  const [sortBy, setSortBy] = useState('date');
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'dark');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);

  useEffect(() => {
    const token = localStorage.getItem('token');
    const userData = localStorage.getItem('user');
    
    if (token && userData) {
      setUser(JSON.parse(userData));
    }
  }, []);

  useEffect(() => {
    if (!user) return;

    const token = localStorage.getItem('token');
    
    Promise.all([
      fetch('/api/subscriptions', {
        headers: { 'Authorization': `Bearer ${token}` }
      }).then((r) => r.json()),
      fetch('/api/exchange-rates').then((r) => r.json()),
    ])
      .then(([subsData, ratesData]) => {
        if (Array.isArray(subsData)) {
          setSubs(subsData);
        } else {
          localStorage.removeItem('token');
          localStorage.removeItem('user');
          setUser(null);
        }
        setExchangeRates(ratesData);
        setLoading(false);
      })
      .catch(() => {
        setError('Не удалось загрузить данные.');
        setLoading(false);
      });
  }, [user]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.name || !form.price || !form.start_date) return;
    
    if (Number(form.price) < 0) {
      setError('Цена не может быть отрицательной');
      return;
    }

    const token = localStorage.getItem('token');
    const url = editingId 
      ? `/api/subscriptions/${editingId}`
      : '/api/subscriptions';
    
    const method = editingId ? 'PUT' : 'POST';

    const res = await fetch(url, {
      method,
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(form),
    });

    if (res.ok) {
      const updated = await res.json();
      
      if (editingId) {
        setSubs((prev) => prev.map((s) => (s.id === editingId ? updated : s)));
        setEditingId(null);
      } else {
        setSubs((prev) => [...prev, updated]);
      }
      
      setForm(emptyForm);
      setShowForm(false);
      setError('');
    } else {
      setError('Ошибка при сохранении подписки');
    }
  }

  function handleEdit(sub) {
    setForm({
      name: sub.name,
      price: sub.price.toString(),
      currency: sub.currency,
      billing_cycle: sub.billing_cycle,
      start_date: sub.start_date,
      category: sub.category,
    });
    setEditingId(sub.id);
    setShowForm(true);
  }

  async function handleDelete(id) {
    const token = localStorage.getItem('token');
    const res = await fetch(`/api/subscriptions/${id}`, { 
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    
    if (res.ok) {
      setSubs((prev) => prev.filter((s) => s.id !== id));
      if (editingId === id) {
        setEditingId(null);
        setForm(emptyForm);
        setShowForm(false);
      }
      setDeleteConfirm(null);
    }
  }

  function handleLogout() {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setUser(null);
    setSubs([]);
  }

  const filteredAndSortedSubs = useMemo(() => {
    let result = subs;
    
    if (searchQuery) {
      result = result.filter(s => 
        s.name.toLowerCase().includes(searchQuery.toLowerCase())
      );
    }
    
    if (filterCategory !== 'all') {
      result = result.filter(s => s.category === filterCategory);
    }
    
    result = [...result].sort((a, b) => {
      if (sortBy === 'date') {
        return new Date(a.next_payment_date) - new Date(b.next_payment_date);
      } else if (sortBy === 'price') {
        return b.price - a.price;
      } else if (sortBy === 'name') {
        return a.name.localeCompare(b.name);
      }
      return 0;
    });
    
    return result;
  }, [subs, searchQuery, filterCategory, sortBy]);

  const stats = useMemo(() => {
    let totalInRub = 0;
    const totalsByCurrency = {};
    
    subs.forEach((s) => {
      const monthly = toMonthly(s.price, s.billing_cycle);
      totalsByCurrency[s.currency] = (totalsByCurrency[s.currency] || 0) + monthly;
      
      const rate = exchangeRates[s.currency] || 1;
      totalInRub += monthly * rate;
    });

    const upcoming = subs.filter((s) => {
      const d = daysUntil(s.next_payment_date);
      return d !== null && Math.abs(d) <= 7;
    });

    return { 
      totalInRub, 
      totalsByCurrency, 
      upcoming,
      yearlyForecast: totalInRub * 12
    };
  }, [subs, exchangeRates]);

  function toggleTheme() {
    setTheme(prev => prev === 'dark' ? 'light' : 'dark');
  }

  if (!user) {
    return <Auth onLogin={setUser} />;
  }

  return (
    <div className="app">
      <header className="header">
        <div className="logo">
          <span className="logo-icon">◎</span>
          <div>
            <h1>SubTracker</h1>
            <p>Контроль подписок и регулярных платежей</p>
          </div>
        </div>
        <div className="header-actions">
          <button className="btn-icon" onClick={toggleTheme} title="Сменить тему">
            {theme === 'dark' ? '☀️' : '🌙'}
          </button>
          <button className="btn-icon" onClick={handleLogout} title="Выйти">
            🚪
          </button>
          <button className="btn-primary" onClick={() => {
            setShowForm((v) => !v);
            if (showForm) {
              setEditingId(null);
              setForm(emptyForm);
            }
          }}>
            {showForm ? '✕ Закрыть' : '+ Добавить подписку'}
          </button>
        </div>
      </header>

      <section className="filters">
        <input
          type="text"
          placeholder="🔍 Поиск по названию..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="search-input"
        />
        <select
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value)}
          className="filter-select"
        >
          <option value="all">Все категории</option>
          <option value="entertainment">Развлечения</option>
          <option value="work">Работа</option>
          <option value="health">Здоровье</option>
          <option value="education">Образование</option>
          <option value="other">Другое</option>
        </select>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          className="filter-select"
        >
          <option value="date">По дате платежа</option>
          <option value="price">По цене</option>
          <option value="name">По названию</option>
        </select>
      </section>

      <section className="stats">
        <div className="stat-card">
          <span className="stat-label">Активных подписок</span>
          <span className="stat-value">{subs.length}</span>
        </div>
        <div className="stat-card accent">
          <span className="stat-label">Расход в месяц</span>
          <span className="stat-value">
            {stats.totalInRub.toLocaleString('ru-RU', { maximumFractionDigits: 0 })} ₽
          </span>
          {Object.keys(stats.totalsByCurrency).length > 0 && (
            <span className="stat-breakdown">
              {Object.entries(stats.totalsByCurrency)
                .map(
                  ([currency, total]) =>
                    `${total.toLocaleString('ru-RU', { maximumFractionDigits: 0 })} ${currencySymbols[currency] || currency}`
                )
                .join(' + ')}
            </span>
          )}
        </div>
        <div className="stat-card">
          <span className="stat-label">Прогноз на год</span>
          <span className="stat-value">
            {stats.yearlyForecast.toLocaleString('ru-RU', { maximumFractionDigits: 0 })} ₽
          </span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Списаний в ближайшие 7 дней</span>
          <span className="stat-value">{stats.upcoming.length}</span>
        </div>
      </section>

      {showForm && (
        <form className="form" onSubmit={handleSubmit}>
          <div className="form-grid">
            <input
              type="text"
              placeholder="Название (Netflix, Spotify...)"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
            <input
              type="number"
              step="0.01"
              min="0"
              placeholder="Цена"
              value={form.price}
              onChange={(e) => setForm({ ...form, price: e.target.value })}
              required
            />
            <select
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value })}
            >
              <option value="RUB">₽ RUB</option>
              <option value="USD">$ USD</option>
              <option value="EUR">€ EUR</option>
            </select>
            <select
              value={form.billing_cycle}
              onChange={(e) => setForm({ ...form, billing_cycle: e.target.value })}
            >
              <option value="monthly">Ежемесячно</option>
              <option value="weekly">Еженедельно</option>
              <option value="yearly">Ежегодно</option>
            </select>
            <input
              type="date"
              value={form.start_date}
              onChange={(e) => setForm({ ...form, start_date: e.target.value })}
              required
              title="Дата оформления подписки"
            />
            <select
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            >
              <option value="entertainment">Развлечения</option>
              <option value="work">Работа</option>
              <option value="health">Здоровье</option>
              <option value="education">Образование</option>
              <option value="other">Другое</option>
            </select>
          </div>
          <button type="submit" className="btn-submit">
            {editingId ? 'Обновить' : 'Сохранить'}
          </button>
        </form>
      )}

      {error && <p className="error">{error}</p>}

      {deleteConfirm && (
        <div className="modal-overlay" onClick={() => setDeleteConfirm(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Удалить подписку?</h3>
            <p>Вы уверены, что хотите удалить "{deleteConfirm.name}"? Это действие нельзя отменить.</p>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setDeleteConfirm(null)}>
                Отмена
              </button>
              <button className="btn-danger" onClick={() => handleDelete(deleteConfirm.id)}>
                Удалить
              </button>
            </div>
          </div>
        </div>
      )}

      <section className="list">
        {loading && <p className="empty">Загрузка...</p>}

        {!loading && filteredAndSortedSubs.length === 0 && !error && (
          <div className="empty">
            <p>{searchQuery || filterCategory !== 'all' ? 'Ничего не найдено' : 'Пока нет подписок 🎉'}</p>
            <p className="empty-sub">
              {searchQuery || filterCategory !== 'all' 
                ? 'Попробуй изменить фильтры' 
                : 'Нажми «Добавить подписку», чтобы начать.'}
            </p>
          </div>
        )}

        <div className="grid">
          {filteredAndSortedSubs.map((s) => {
            const days = daysUntil(s.next_payment_date);
            const soon = days !== null && Math.abs(days) <= 7;
            const past = days !== null && days < 0;

            return (
              <article key={s.id} className={`card ${soon ? 'soon' : ''}`}>
                <div className="card-top">
                  <span className={`badge badge-${s.category}`}>
                    {categoryLabels[s.category] || s.category}
                  </span>
                  <div className="card-actions">
                    <button
                      className="edit-btn"
                      onClick={() => handleEdit(s)}
                      title="Редактировать"
                    >
                      ✎
                    </button>
                    <button
                      className="delete-btn"
                      onClick={() => setDeleteConfirm(s)}
                      title="Удалить"
                    >
                      ✕
                    </button>
                  </div>
                </div>
                <h3 className="card-title">{s.name}</h3>
                <p className="card-price">
                  {currencySymbols[s.currency] || s.currency}
                  {Number(s.price).toLocaleString('ru-RU')}
                  <span className="cycle">
                    {' / '}
                    {cycleLabels[s.billing_cycle] || s.billing_cycle}
                  </span>
                </p>
                <div className="card-dates">
                  <p className="date-info">
                    <span className="date-label">Оформлена:</span>
                    <span>{new Date(s.start_date).toLocaleDateString('ru-RU')}</span>
                  </p>
                  <p className={`date-info ${soon ? 'soon' : past ? 'past' : ''}`}>
                    <span className="date-label">След. платёж:</span>
                    <span>
                      {past
                        ? `${new Date(s.next_payment_date).toLocaleDateString('ru-RU')} (просрочен)`
                        : days === 0
                        ? 'Сегодня!'
                        : `${new Date(s.next_payment_date).toLocaleDateString('ru-RU')} (через ${days} дн.)`}
                    </span>
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}