-- 이미 만든 문의게시판 표에 연락처 칸을 추가합니다 (한 번만 실행, 새 설치는 board-schema.sql 에 포함)
-- 적용: npx wrangler d1 execute reversroad-stats --remote --file worker/board-migrate-contact.sql
ALTER TABLE inquiries ADD COLUMN phone TEXT;
ALTER TABLE inquiries ADD COLUMN email TEXT;
