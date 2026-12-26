'use strict';

/**
 * 문의게시판.
 *
 * 로컬 서버(node:sqlite)와 Cloudflare Worker(D1)가 같은 코드를 씁니다.
 * db 는 D1 모양(prepare().bind().all()/first()/run())이면 됩니다.
 *
 * - 공개 API 는 비밀글의 제목·내용·이름을 절대 내보내지 않습니다.
 *   비밀글은 작성 비밀번호를 맞혀야 열립니다.
 * - 전화번호·이메일은 관리자에게만 그대로 보이고, 작성자가 비밀번호로 열면 가린 값만 보입니다.
 * - 관리자 API(/api/admin/board…)는 로그인한 관리자만 씁니다.
 */

const { HttpError } = require('./meta');

const CATEGORIES = ['앱 오류', '결과 오류', '콘텐츠 정정', '앱 제안', '광고·제휴', '개인정보', '기타'];
const ALWAYS_SECRET = new Set(['개인정보']);
const LIMITS = { name: 20, title: 80, content: 3000, reply: 3000, email: 100, passwordMin: 6, passwordMax: 64 };
const PAGE_SIZE = 15;
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const HASH_ROUNDS = 100000; // Workers WebCrypto 의 PBKDF2 상한

/* ------------------------------------------------ 입력 정리 */

function clean(value, { multiline = false } = {}) {
  let text = typeof value === 'string' ? value.normalize('NFC').replace(/\r\n?/g, '\n') : '';
  // 제어 문자와 글자 방향을 뒤집는 문자를 뺍니다 (줄바꿈·탭은 여러 줄 입력에서만 허용)
  text = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '');
  return (multiline ? text : text.replace(/\s+/g, ' ')).trim();
}

function field(value, label, max, options) {
  const text = clean(value, options);
  if (!text) throw new HttpError(400, `${label} 입력해 주세요`);
  if ([...text].length > max) throw new HttpError(400, `${label} ${max}자 이내로 줄여 주세요`);
  return text;
}

/** 전화번호(선택) → 010-1234-5678 꼴로 맞춥니다 */
function parsePhone(value) {
  const text = clean(value);
  if (!text) return null;
  const digits = text.replace(/[\s.()-]/g, '');
  const match = digits.match(/^(02|0\d{2})(\d{3,4})(\d{4})$/);
  if (!match) throw new HttpError(400, '전화번호를 010-1234-5678 형식으로 입력해 주세요');
  return match.slice(1).join('-');
}

/** 이메일(선택) */
function parseEmail(value) {
  const text = clean(value);
  if (!text) return null;
  if (text.length > LIMITS.email || !/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(text)) {
    throw new HttpError(400, '이메일을 name@example.com 형식으로 입력해 주세요');
  }
  return text;
}

function parseInquiry(body) {
  const category = CATEGORIES.includes(body.category) ? body.category : null;
  if (!category) throw new HttpError(400, '문의 종류를 골라 주세요');
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < LIMITS.passwordMin || password.length > LIMITS.passwordMax) {
    throw new HttpError(400, `비밀번호는 ${LIMITS.passwordMin}자 이상 ${LIMITS.passwordMax}자 이하로 정해 주세요`);
  }
  const inquiry = {
    category,
    name: field(body.name, '이름을', LIMITS.name),
    phone: parsePhone(body.phone),
    email: parseEmail(body.email),
    title: field(body.title, '제목을', LIMITS.title),
    content: field(body.content, '내용을', LIMITS.content, { multiline: true }),
    secret: ALWAYS_SECRET.has(category) || body.secret !== false,
    password,
  };
  if (body.agree !== true) throw new HttpError(400, '개인정보 수집·이용에 동의해 주세요');
  return inquiry;
}

/* ------------------------------------------------ 비밀번호 */

const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => Uint8Array.from(hex.match(/../g) || [], (h) => parseInt(h, 16));

async function derive(password, salt, rounds) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return toHex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, key, 256));
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${HASH_ROUNDS}$${toHex(salt)}$${await derive(password, salt, HASH_ROUNDS)}`;
}

async function verifyPassword(password, stored) {
  const [kind, rounds, salt, hash] = String(stored).split('$');
  if (kind !== 'pbkdf2' || typeof password !== 'string' || !password || password.length > LIMITS.passwordMax) return false;
  const actual = await derive(password, fromHex(salt), Number(rounds));
  let diff = actual.length ^ hash.length;
  for (let i = 0; i < actual.length; i += 1) diff |= actual.charCodeAt(i) ^ hash.charCodeAt(i);
  return diff === 0;
}

/* ------------------------------------------------ 횟수 제한 */

/** IPv6 는 한 사람이 /64 를 통째로 쓰므로 앞 네 묶음만 봅니다 */
function ipScope(ip) {
  const text = String(ip || 'unknown');
  if (!text.includes(':') || text.includes('.')) return text;
  const [head, tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return full.slice(0, 4).join(':');
}

async function visitorKey(secret, ip) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(`board|${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(ipScope(ip)))).slice(0, 24);
}

/** 한 문장으로 세고 기록하므로 동시에 여러 번 보내도 한도를 넘지 않습니다 */
async function hit(db, key, max, windowMs, message) {
  const now = Date.now();
  const res = await db
    .prepare('INSERT INTO board_attempts (key, ts) SELECT ?, ? WHERE (SELECT COUNT(*) FROM board_attempts WHERE key = ? AND ts > ?) < ?')
    .bind(key, now, key, now - windowMs, max)
    .run();
  if (!res.meta.changes) throw new HttpError(429, message);
}

async function pruneBoard(db) {
  await db.prepare('DELETE FROM board_attempts WHERE ts < ?').bind(Date.now() - DAY).run();
}

/* ------------------------------------------------ 내보내는 모양 */

const maskName = (name) => {
  const chars = [...name];
  return chars[0] + '*'.repeat(Math.max(1, Math.min(chars.length - 1, 3)));
};

const maskPhone = (phone) => phone && phone.replace(/-\d+-/, (mid) => `-${'*'.repeat(mid.length - 2)}-`);
const maskEmail = (email) => email && email.replace(/^(.{1,2}).*@/, '$1***@');

function summary(row) {
  const secret = Boolean(row.secret);
  return {
    id: row.id,
    createdAt: row.created_at,
    category: row.category,
    secret,
    title: secret ? null : row.title,
    name: secret ? maskName(row.name) : row.name,
    answered: Boolean(row.replied_at),
  };
}

function detail(row) {
  return {
    id: row.id,
    createdAt: row.created_at,
    category: row.category,
    secret: Boolean(row.secret),
    title: row.title,
    name: row.name,
    content: row.content,
    reply: row.reply || null,
    repliedAt: row.replied_at || null,
  };
}

/** 비밀번호로 연 작성자에게는 맞게 적었는지 알아볼 만큼만 보여 줍니다 */
const authorDetail = (row) => ({ ...detail(row), phone: maskPhone(row.phone), email: maskEmail(row.email) });
const adminDetail = (row) => ({ ...detail(row), phone: row.phone, email: row.email });

async function findRow(db, id) {
  const row = await db.prepare('SELECT * FROM inquiries WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, '없거나 삭제된 문의입니다');
  return row;
}

/* ------------------------------------------------ API */

const ok = (data, status = 200) => ({ status, data });

async function unlock({ db, ip, secret }, row, password) {
  const wait = '비밀번호를 너무 많이 틀렸습니다. 10분 뒤에 다시 시도해 주세요';
  const who = await visitorKey(secret, ip);
  await hit(db, `open:${who}`, 10, 10 * MINUTE, wait);
  await hit(db, `post:${row.id}`, 60, 60 * MINUTE, wait);
  if (!(await verifyPassword(password, row.pass_hash))) throw new HttpError(403, '비밀번호가 맞지 않습니다');
}

async function handlePublic(ctx, method, rest, body, query) {
  const { db } = ctx;
  if (rest === '' && method === 'GET') {
    const { total } = await db.prepare('SELECT COUNT(*) AS total FROM inquiries').first();
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(pages, Math.max(1, Math.floor(Number(query.page)) || 1));
    const { results } = await db
      .prepare('SELECT id, created_at, category, name, title, secret, replied_at FROM inquiries ORDER BY id DESC LIMIT ? OFFSET ?')
      .bind(PAGE_SIZE, (page - 1) * PAGE_SIZE)
      .all();
    return ok({ items: results.map(summary), total, page, pages });
  }

  if (rest === '' && method === 'POST') {
    // 사람에게는 보이지 않는 칸입니다. 채워져 있으면 자동 등록 프로그램으로 봅니다.
    if (body.website) throw new HttpError(400, '등록하지 못했습니다');
    const inquiry = parseInquiry(body);
    const who = await visitorKey(ctx.secret, ctx.ip);
    await pruneBoard(db);
    await hit(db, `write:${who}`, 3, 10 * MINUTE, '문의를 연속으로 많이 남기셨습니다. 10분 뒤에 다시 시도해 주세요');
    await hit(db, 'write:all', 200, DAY, '오늘은 문의를 더 받을 수 없습니다. 이메일로 보내 주세요');
    const res = await db
      .prepare('INSERT INTO inquiries (created_at, category, name, title, content, secret, pass_hash, phone, email) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(Date.now(), inquiry.category, inquiry.name, inquiry.title, inquiry.content, inquiry.secret ? 1 : 0, await hashPassword(inquiry.password), inquiry.phone, inquiry.email)
      .run();
    return ok({ id: Number(res.meta.last_row_id), secret: inquiry.secret }, 201);
  }

  const match = rest.match(/^\/(\d{1,12})(\/open|\/delete)?$/);
  if (!match) return null;
  const id = Number(match[1]);

  if (!match[2] && method === 'GET') {
    const row = await findRow(db, id);
    return ok({ item: row.secret ? { ...summary(row), locked: true } : detail(row) });
  }
  if (match[2] && method === 'POST') {
    const row = await findRow(db, id);
    await unlock(ctx, row, body.password);
    if (match[2] === '/open') return ok({ item: authorDetail(row) });
    await db.prepare('DELETE FROM inquiries WHERE id = ?').bind(id).run();
    return ok({ ok: true });
  }
  return null;
}

async function handleAdmin({ db }, method, rest, body, query) {
  if (rest === '' && method === 'GET') {
    const counts = await db.prepare('SELECT COUNT(*) AS total, COUNT(*) - COUNT(replied_at) AS waiting FROM inquiries').first();
    const waitingOnly = query.filter === 'waiting';
    const size = 20;
    const pages = Math.max(1, Math.ceil((waitingOnly ? counts.waiting : counts.total) / size));
    const page = Math.min(pages, Math.max(1, Math.floor(Number(query.page)) || 1));
    const { results } = await db
      .prepare(`SELECT * FROM inquiries ${waitingOnly ? 'WHERE replied_at IS NULL' : ''} ORDER BY id DESC LIMIT ? OFFSET ?`)
      .bind(size, (page - 1) * size)
      .all();
    return ok({ items: results.map(adminDetail), total: counts.total, waiting: counts.waiting, page, pages });
  }

  const match = rest.match(/^\/(\d{1,12})(\/reply|\/secret)?$/);
  if (!match) return null;
  const id = Number(match[1]);

  if (match[2] === '/reply' && method === 'PUT') {
    const reply = field(body.reply, '답변을', LIMITS.reply, { multiline: true });
    await findRow(db, id);
    await db.prepare('UPDATE inquiries SET reply = ?, replied_at = ? WHERE id = ?').bind(reply, Date.now(), id).run();
    return ok({ item: adminDetail(await findRow(db, id)) });
  }
  // 개인정보가 적힌 공개 글을 가릴 때 씁니다. 비밀글을 공개로 되돌리는 기능은 두지 않습니다.
  if (match[2] === '/secret' && method === 'PUT') {
    await findRow(db, id);
    await db.prepare('UPDATE inquiries SET secret = 1 WHERE id = ?').bind(id).run();
    return ok({ ok: true });
  }
  if (!match[2] && method === 'DELETE') {
    await findRow(db, id);
    await db.prepare('DELETE FROM inquiries WHERE id = ?').bind(id).run();
    return ok({ ok: true });
  }
  return null;
}

/**
 * /api/board…, /api/admin/board… 를 처리합니다. 해당 주소가 아니면 null.
 * ctx: { db, ip, secret(서명 키), isAdmin }
 */
async function handleBoard(ctx, { method, path, query = {}, body = {} }) {
  const match = path.match(/^\/api\/(admin\/)?board(\/.*)?$/);
  if (!match) return null;
  const input = body && typeof body === 'object' ? body : {};
  if (match[1] && !ctx.isAdmin) throw new HttpError(401, '로그인이 필요합니다');
  if (!ctx.db) throw new HttpError(503, '문의게시판을 준비하고 있습니다. 이메일로 문의해 주세요');
  try {
    return await (match[1] ? handleAdmin : handlePublic)(ctx, method, match[2] || '', input, query);
  } catch (err) {
    if (/no such table/i.test(String(err && err.message))) {
      throw new HttpError(503, '문의게시판을 준비하고 있습니다. 이메일로 문의해 주세요');
    }
    throw err;
  }
}

module.exports = { handleBoard, pruneBoard, CATEGORIES, ALWAYS_SECRET, LIMITS };
