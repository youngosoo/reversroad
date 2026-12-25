-- 접속 환경 지표 추가 (2026-11-18)
--   device : mobile | tablet | desktop | bot
--   os     : iOS | Android | Windows | macOS | Linux | ChromeOS | 기타
--   browser: Chrome | Safari | Edge | Firefox | Samsung | Opera | 기타
-- 한 번만 실행하는 마이그레이션입니다. (이미 열이 있으면 오류가 나며, 그때는 건너뛰면 됩니다.)

ALTER TABLE views ADD COLUMN device TEXT NOT NULL DEFAULT 'desktop';
ALTER TABLE views ADD COLUMN os TEXT NOT NULL DEFAULT '기타';
ALTER TABLE views ADD COLUMN browser TEXT NOT NULL DEFAULT '기타';
