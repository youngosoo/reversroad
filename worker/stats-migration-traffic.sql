-- 유입 분석용 칸 추가 (2026-12-31): 검색어, 시·도 코드
-- 한 번만 실행합니다. 이 칸이 있어야 새 코드가 방문을 기록하므로 배포하기 전에 실행하세요.
-- 적용: npx wrangler d1 execute reversroad-stats --remote --file worker/stats-migration-traffic.sql
ALTER TABLE views ADD COLUMN region TEXT;
ALTER TABLE views ADD COLUMN term TEXT;
