// Запуск: BOT_TOKEN=... ADMIN_IDS=123456789 node server.js   (Node 18+, без зависимостей)
// Нужен HTTPS (например, за Caddy/nginx или на Render/Railway/Fly). Файлы index.html, admin.html лежат рядом.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { BOT_TOKEN = '', ADMIN_IDS = '', PORT = 3000 } = process.env;
const ADMINS = ADMIN_IDS.split(',').map(s => s.trim()).filter(Boolean);
const FILE = path.join(__dirname, 'db.json');
let db = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};
db.students = db.students || {}; db.requests = db.requests || [];
const save = () => fs.writeFileSync(FILE, JSON.stringify(db));

function auth(h) { // проверка подписи Telegram initData
  if (!h || !BOT_TOKEN) return null;
  const p = new URLSearchParams(h), hash = p.get('hash'); p.delete('hash');
  const str = [...p.entries()].map(([k, v]) => k + '=' + v).sort().join('\n');
  const key = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const sig = crypto.createHmac('sha256', key).update(str).digest('hex');
  if (sig !== hash || Date.now() / 1000 - Number(p.get('auth_date')) > 86400 * 7) return null;
  try { return JSON.parse(p.get('user')); } catch (e) { return null; }
}
const notify = text => ADMINS.forEach(id => fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: id, text })
}).catch(() => {}));
const str = (v, n = 300) => String(v ?? '').slice(0, n);

http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  const send = (code, data, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' }); res.end(type === 'application/json' ? JSON.stringify(data) : data); };
  if (req.method === 'GET' && ['/', '/index.html', '/admin.html'].includes(url)) {
    const f = url === '/admin.html' ? 'admin.html' : 'index.html';
    return send(200, fs.readFileSync(path.join(__dirname, f), 'utf8').replace('<head>', '<head>\n<meta name="api-base" content="">'), 'text/html');
  }
  if (!url.startsWith('/api/')) return send(404, { error: 'not found' });
  const u = auth(req.headers['x-init-data']); if (!u) return send(401, { error: 'unauthorized' });
  const isAdmin = ADMINS.includes(String(u.id));
  let body = {}; if (req.method !== 'GET') { let s = ''; for await (const c of req) s += c; try { body = JSON.parse(s || '{}'); } catch (e) { return send(400, { error: 'bad json' }); } }

  if (url === '/api/public' && req.method === 'GET') {
    const { requests, students, ...pub } = db;
    const booked = requests.filter(r => r.type === 'booking' && r.status !== 'declined').map(r => r.date + ' ' + r.time);
    return send(200, { ...pub, slots: { ...pub.slots, blocked: [...(pub.slots?.blocked || []), ...booked] }, me: students[u.id] || null, isAdmin });
  }
  if (url === '/api/request' && req.method === 'POST') {
    if (!['booking', 'reschedule'].includes(body.type)) return send(400, { error: 'type' });
    const r = { type: body.type, id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), user: String(u.id), name: str(u.first_name, 60), status: 'new', at: new Date().toISOString(),
      date: str(body.date, 10), time: str(body.time, 5), comment: str(body.comment, 400), format: str(body.format, 80), lesson: str(body.lesson, 120), lessonId: str(body.lessonId, 40), reason: str(body.reason, 80), window: str(body.window, 80) };
    if (r.type === 'booking' && db.requests.some(x => x.type === 'booking' && x.status !== 'declined' && x.date === r.date && x.time === r.time)) return send(409, { error: 'slot taken' });
    db.requests.push(r); save();
    notify(`${r.type === 'booking' ? 'Новая запись' : 'Запрос на перенос'}: ${r.name}\n${r.type === 'booking' ? r.format : r.lesson}, ${r.date} ${r.time}${r.reason ? '\nПричина: ' + r.reason + ', окно: ' + r.window : ''}${r.comment ? '\n«' + r.comment + '»' : ''}`);
    return send(200, { ok: true });
  }
  if (!isAdmin) return send(403, { error: 'forbidden' });
  if (url === '/api/admin' && req.method === 'GET') return send(200, db);
  if (url === '/api/admin' && req.method === 'PUT') { const { requests } = db; db = { ...body, requests }; db.students = db.students || {}; save(); return send(200, { ok: true }); }
  if (url === '/api/admin/request' && req.method === 'POST') {
    const r = db.requests.find(x => x.id === body.id); if (!r) return send(404, { error: 'no request' });
    if (body.status === 'delete') db.requests = db.requests.filter(x => x !== r); else r.status = body.status;
    save();
    if (['confirmed', 'declined'].includes(body.status)) fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: r.user, text: body.status === 'confirmed' ? 'Ваша заявка подтверждена.' : 'К сожалению, заявку не удалось подтвердить. Выберите другое время.' }) }).catch(() => {});
    return send(200, { ok: true });
  }
  send(404, { error: 'not found' });
}).listen(PORT, () => console.log('Server on :' + PORT));
