-- 문의게시판 (Cloudflare D1, 방문 통계와 같은 데이터베이스)
-- 적용: npx wrangler d1 execute reversroad-stats --remote --file worker/board-schema.sql

CREATE TABLE IF NOT EXISTS inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,      -- unix ms
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  secret INTEGER NOT NULL DEFAULT 1,-- 1 이면 비밀번호나 관리자 로그인이 있어야 볼 수 있음
  pass_hash TEXT NOT NULL,          -- PBKDF2 해시 (원문 저장 안 함)
  reply TEXT,
  replied_at INTEGER,
  phone TEXT,                       -- 선택 입력. 공개 API 로는 가린 값도 작성자에게만 보냄
  email TEXT
);

-- 도배·비밀번호 대입 제한용. IP 원문 대신 서명 해시만 남기고 하루 뒤 지웁니다.
CREATE TABLE IF NOT EXISTS board_attempts (
  key TEXT NOT NULL,
  ts INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_board_attempts ON board_attempts(key, ts);
