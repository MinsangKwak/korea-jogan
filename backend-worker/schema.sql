-- 독자 추적 요청 표 저장소(Cloudflare D1)
-- 사용자는 사이트 자체 번호(uid)로 두고, 로그인 계정(카카오·구글 등)은 identities로 그 번호에 잇는다
-- 계정 번호 원문은 저장하지 않고 비밀 값으로 HMAC한 subject만 둔다. 닉네임은 관리자 회원 목록용으로 두고 사진은 저장하지 않는다
-- 적용: wrangler d1 execute korea-jogan-favorites --remote --file backend-worker/schema.sql
CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  name TEXT
);

CREATE TABLE IF NOT EXISTS identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX IF NOT EXISTS identities_uid ON identities (uid);

-- 로그인 뒤 지면으로 돌아갈 때 쓰는 1회용 코드(2분). profile은 화면 표시용 이름·사진 주소로, 코드를 쓰면 함께 지운다
CREATE TABLE IF NOT EXISTS login_codes (
  code TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  profile TEXT
);

-- 한 사람이 기사(또는 추적)마다 한 표. capped=1은 하루 상한을 넘긴 표라 집계에서 뺀다
CREATE TABLE IF NOT EXISTS votes (
  uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('story', 'tracker')),
  created_at INTEGER NOT NULL,
  day TEXT NOT NULL,
  capped INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (uid, key)
);
CREATE INDEX IF NOT EXISTS votes_key ON votes (key, created_at);
CREATE INDEX IF NOT EXISTS votes_day ON votes (uid, day);

-- 표를 받은 기사의 공개 정보. 관리자 후보 목록에 제목을 보이려고 둔다
CREATE TABLE IF NOT EXISTS stories (
  key TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  first_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  threshold INTEGER NOT NULL DEFAULT 5,
  window_days INTEGER NOT NULL DEFAULT 14,
  daily_cap INTEGER NOT NULL DEFAULT 20
);
INSERT OR IGNORE INTO settings (id) VALUES (1);

-- 관리자 결정: approved(새 추적으로), merged(기존 추적에 합침), held(보류)
CREATE TABLE IF NOT EXISTS candidates (
  key TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'merged', 'held')),
  tracker_id TEXT,
  decided_at INTEGER NOT NULL
);
