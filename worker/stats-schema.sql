-- 리버스로드 대시보드용 방문 통계 (Cloudflare D1)
-- 무료 플랜: 행 쓰기 10만/일 · 읽기 500만/일 — KV(1,000 쓰기/일)와 별도입니다.

CREATE TABLE IF NOT EXISTS views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,              -- unix ms
  day TEXT NOT NULL,                -- 한국 시간 기준 YYYY-MM-DD
  path TEXT NOT NULL,               -- 쿼리 없는 경로
  app_id TEXT,                      -- /apps/<id>/… 이면 앱 id
  kind TEXT NOT NULL DEFAULT 'page',-- page | app
  status INTEGER NOT NULL DEFAULT 200,
  visitor TEXT NOT NULL,            -- IP+UA+날짜 해시 (원본 IP 저장 안 함)
  country TEXT,                     -- CF 국가 코드
  ref TEXT,                         -- 유입 호스트, direct(직접 방문), internal(사이트 안 이동)
  ua TEXT NOT NULL DEFAULT 'desktop',-- bot | mobile | desktop
  device TEXT NOT NULL DEFAULT 'desktop', -- mobile | tablet | desktop | bot
  os TEXT NOT NULL DEFAULT '기타',   -- iOS | Android | Windows | macOS | Linux | ChromeOS | 기타
  browser TEXT NOT NULL DEFAULT '기타', -- Chrome | Safari | Edge | Firefox | Samsung | Opera | 기타
  region TEXT,                      -- 한국 방문의 시·도 코드 (ISO 3166-2:KR 숫자)
  term TEXT                         -- 검색엔진이나 광고 링크가 알려 준 검색어
);

CREATE INDEX IF NOT EXISTS idx_views_day ON views(day);
CREATE INDEX IF NOT EXISTS idx_views_app_day ON views(app_id, day);
CREATE INDEX IF NOT EXISTS idx_views_status_day ON views(status, day);
