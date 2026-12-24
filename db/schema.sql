CREATE TABLE IF NOT EXISTS users (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email         VARCHAR(255) NOT NULL UNIQUE,
  name          VARCHAR(40)  NOT NULL,
  password_hash CHAR(60)     NOT NULL,
  created_at    TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
) DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS tracks (
  user_id      INT UNSIGNED NOT NULL,
  id           CHAR(36)     NOT NULL,
  title        VARCHAR(255) NOT NULL,
  artist       VARCHAR(255) NOT NULL DEFAULT '',
  album        VARCHAR(255) NOT NULL DEFAULT '',
  album_artist VARCHAR(255) NOT NULL DEFAULT '',
  genre        VARCHAR(100) NOT NULL DEFAULT '',
  composer     VARCHAR(255) NOT NULL DEFAULT '',
  release_date VARCHAR(20)  NOT NULL DEFAULT '',
  track_no     VARCHAR(10)  NOT NULL DEFAULT '',
  track_total  VARCHAR(10)  NOT NULL DEFAULT '',
  disc_no      VARCHAR(10)  NOT NULL DEFAULT '',
  disc_total   VARCHAR(10)  NOT NULL DEFAULT '',
  catalog_no   VARCHAR(100) NOT NULL DEFAULT '',
  lyrics       MEDIUMTEXT,
  duration     DOUBLE       NOT NULL DEFAULT 0,
  audio_id     CHAR(36),
  cover_id     CHAR(36),
  extra        MEDIUMTEXT,
  added_at     BIGINT       NOT NULL,
  updated_at   BIGINT       NOT NULL,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS playlists (
  user_id    INT UNSIGNED NOT NULL,
  id         CHAR(36)     NOT NULL,
  name       VARCHAR(80)  NOT NULL,
  created_at BIGINT       NOT NULL,
  updated_at BIGINT       NOT NULL,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS playlist_tracks (
  user_id     INT UNSIGNED NOT NULL,
  playlist_id CHAR(36)     NOT NULL,
  position    INT UNSIGNED NOT NULL,
  track_id    CHAR(36)     NOT NULL,
  PRIMARY KEY (user_id, playlist_id, position),
  FOREIGN KEY (user_id, playlist_id) REFERENCES playlists (user_id, id) ON DELETE CASCADE
) DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS covers (
  user_id INT UNSIGNED NOT NULL,
  id      CHAR(36)     NOT NULL,
  image   MEDIUMBLOB   NOT NULL,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS sessions (
  session_id VARCHAR(128) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  expires    INT UNSIGNED NOT NULL,
  data       MEDIUMTEXT
) DEFAULT CHARSET = utf8mb4;
