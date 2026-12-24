-- 개발용 테스트 데이터. 배포 서버에는 넣지 않는다.
-- 로그인: test@example.com / password-1234
INSERT IGNORE INTO users (email, name, password_hash) VALUES
  ('test@example.com', '테스트', '$2b$12$SS3hnVdBuz2wIgz8PhzlPu2ej7iG.pXMzNhKjSGEUwsw8oIXZENC.');

SET @user = (SELECT id FROM users WHERE email = 'test@example.com');
INSERT IGNORE INTO playlists (user_id, id, name, created_at, updated_at) VALUES
  (@user, '00000000-0000-4000-8000-000000000001', '테스트 플레이리스트', 1767225600000, 1767225600000);
