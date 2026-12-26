'use strict';

/**
 * 로컬 서버용 문의게시판 저장소 (data/board.sqlite).
 * 배포 서버의 D1 과 같은 표를 쓰고, 같은 호출 모양으로 감쌉니다. Node 22.13 이상이 필요합니다.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let db = null;

function openBoard() {
  if (db) return db;
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
  const sqlite = new DatabaseSync(path.join(ROOT, 'data', 'board.sqlite'));
  sqlite.exec(fs.readFileSync(path.join(ROOT, 'worker', 'board-schema.sql'), 'utf8'));
  // 연락처 칸이 없던 때 만든 파일이면 칸을 추가합니다
  const columns = sqlite.prepare('PRAGMA table_info(inquiries)').all().map((c) => c.name);
  for (const name of ['phone', 'email']) {
    if (!columns.includes(name)) sqlite.exec(`ALTER TABLE inquiries ADD COLUMN ${name} TEXT`);
  }
  const wrap = (sql, args = []) => ({
    bind: (...next) => wrap(sql, next),
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
    first: async () => sqlite.prepare(sql).get(...args) || null,
    run: async () => {
      const res = sqlite.prepare(sql).run(...args);
      return { meta: { changes: Number(res.changes), last_row_id: Number(res.lastInsertRowid) } };
    },
  });
  db = { prepare: (sql) => wrap(sql) };
  return db;
}

module.exports = { openBoard };
