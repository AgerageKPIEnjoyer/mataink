-- Development data for the catalog, search, comic page and reading mode (docs/data-model.md, section 6).
-- FOR LOCAL DEVELOPMENT ONLY. Every script in db/init runs on a fresh database volume, so a real deployment must not
-- mount this file. The accounts below have well-known passwords (see README.md, "Dev accounts").
-- The moderator Pedro is created by 03_moderator.sql and is not inserted here.
--
-- Storage keys are deterministic and extensionless; "npm run seed:media" uploads an image for every key used here:
--   covers/<slug>            previews/<slug>/1..6            pages/<slug>/1..8
-- Many episodes share the same few page objects, which keeps the media small.

BEGIN;

-- ---------------------------------------------------------------------------
-- Users. Emilia is a reader with an author profile. reader@ buys episodes. fan1..fan8 only rate and like.
-- Hashes made with: node scripts/hash-password.mjs "<password>"   (Emilia2026 / Reader2026)
-- ---------------------------------------------------------------------------
INSERT INTO users (email, password_hash, nickname, balance) VALUES
    ('emilia@mataink.local', '$2b$12$hgKosiKK/Bkp/YuRRzpPnu2F.WbnYloffU3xto6THqkxI2b40ZYZ.', 'Emilia', 300),
    ('reader@mataink.local', '$2b$12$Jz1jN7vv997y.6ibyiD4me519TATXz5EMQt9WV8qRDlz7NfwVX3z2', 'Reader', 100);

INSERT INTO users (email, password_hash, nickname)
SELECT 'fan' || n || '@mataink.local', '$2b$12$Jz1jN7vv997y.6ibyiD4me519TATXz5EMQt9WV8qRDlz7NfwVX3z2', 'Fan' || n
  FROM generate_series(1, 8) AS n;

-- 20 coins earned: Emilia sold two episodes to reader@ (see fin_transaction below).
INSERT INTO author_profile (user_id, bio, social_links, earned_coins)
SELECT id,
       'Emilia — авторка коміксів у жанрах супергероїки та фентезі. Створює історії про звичайних людей у незвичайних світах.',
       'https://example.com/emilia https://example.org/emilia-art',
       20
  FROM users WHERE email = 'emilia@mataink.local';

-- ---------------------------------------------------------------------------
-- Comics (ids 1..6). The sixth is a draft: it must never appear in the catalog.
-- ---------------------------------------------------------------------------
INSERT INTO comic (id, owner_id, title, synopsis, cover_url, status, created_at)
SELECT c.id, u.id, c.title, c.synopsis, 'covers/' || c.slug, c.status, c.created_at
  FROM users u
 CROSS JOIN (VALUES
    (1, 'ascend-of-titanblade', 'Ascend of Titanblade',
     'Історія про п’ятьох супергероїв, які рятують світ. Їх знає кожен, але ніхто не знає, хто вони насправді. Коли стародавній розлом розколює горизонт метрополісу, варта Titan Core має об’єднатися, перш ніж небесний катаклізм поглине Землю.',
     'published', timestamptz '2025-11-10 09:00:00+00'),
    (2, 'midnight-meridian', 'Midnight Meridian',
     'Детектив Меридіан розслідує серію загадкових зникнень у нічному місті, де вулиці змінюють напрямок після опівночі. Кожен свідок розповідає іншу версію подій, а докази зникають разом зі світлом ліхтарів. Чи вдасться їй знайти правду до світанку?',
     'published', timestamptz '2025-11-25 09:00:00+00'),
    (3, 'runes-of-aeloria', 'Runes of Aeloria',
     'Молода чарівниця вирушає в мандрівку загубленим королівством, щоб зібрати давні руни та зупинити пробудження дракона. Попереду на неї чекають підступні союзники, стародавні руїни та несподівана дружба.',
     'published', timestamptz '2025-12-05 09:00:00+00'),
    (4, 'echoes-of-the-void', 'Echoes of the Void',
     'Екіпаж дослідницького корабля отримує сигнал із порожнечі за межами відомого простору. Чим ближче вони підлітають до джерела, тим більше дивних відлунь чують у власних думках. Ніхто не знає, чи повернуться вони додому.',
     'published', timestamptz '2025-12-15 09:00:00+00'),
    (5, 'chrono-sovereign', 'Chrono Sovereign',
     'Король, який керує часом, втрачає свій годинник у день коронації. Його сестра та мандрівний годинникар шукають викрадений механізм, перш ніж минуле остаточно зітре майбутнє королівства.',
     'published', timestamptz '2026-01-05 09:00:00+00'),
    (6, 'draft-sketchbook', 'Draft Sketchbook',
     'Чернетка, яку ще ніхто не бачив.',
     'draft', timestamptz '2026-02-01 09:00:00+00')
 ) AS c(id, slug, title, synopsis, status, created_at)
 WHERE u.email = 'emilia@mataink.local';

SELECT setval(pg_get_serial_sequence('comic', 'id'), 6);

-- Genres: 1 Бойовик, 2 Супергерої, 3 Фентезі, 4 Пригоди, 5 Нуар, 6 Містика, 7 Наукова фантастика, 8 Романтика.
INSERT INTO comic_genre (comic_id, genre_id) VALUES
    (1, 1), (1, 2),
    (2, 5), (2, 6),
    (3, 3), (3, 4),
    (4, 7), (4, 6),
    (5, 3), (5, 7),
    (6, 8);

INSERT INTO comic_credit (comic_id, person_name, credit_role) VALUES
    (1, 'Rebecca Wilson', 'Сценарій'),
    (1, 'Tim Hook', 'Художник'),
    (2, 'Jonathan Vance', 'Сценарій'),
    (3, 'Elina Thorne', 'Сценарій'),
    (4, 'Kaelen Cross', 'Сценарій'),
    (5, 'Marcus Cole', 'Сценарій'),
    (5, 'Jen Larson', 'Художник'),
    (6, 'Emilia', 'Автор');

-- ---------------------------------------------------------------------------
-- Episodes. Weekly dates (the first episode of Ascend is 17 Nov 2025, as on screen 4.5).
-- ---------------------------------------------------------------------------
-- Ascend of Titanblade: 24 published episodes and episode 25 on moderation. Free: 1, 3, 10, 24. The rest cost 10 C.
INSERT INTO episode (comic_id, number, title, preview_url, access_type, price, status, views_count, created_at)
SELECT 1, n,
       (ARRAY['Пролог: Пробудження', 'Тіні над містом', 'Розлом', 'Остання варта', 'Серце Титана', 'Ціна вогню',
              'Хмарочос', 'Шепіт сталі', 'Падіння', 'Нічна зміна', 'Брама світла', 'Відлуння війни', 'Клинок і щит',
              'Зоряний дощ', 'Під землею', 'Гроза', 'Союзники', 'Темний бік', 'Новий світанок', 'Вогняна межа',
              'Тиха година', 'Розбите небо', 'Кордон', 'Повернення', 'Бунт машин'])[n],
       'previews/ascend-of-titanblade/' || ((n - 1) % 6 + 1),
       CASE WHEN n IN (1, 3, 10, 24) THEN 'free' ELSE 'paid' END,
       CASE WHEN n IN (1, 3, 10, 24) THEN NULL ELSE 10 END,
       CASE WHEN n = 25 THEN 'on_moderation' ELSE 'published' END,
       CASE WHEN n = 25 THEN 0 ELSE 60000 - n * 1500 END,
       timestamptz '2025-11-17 10:00:00+00' + (n - 1) * interval '7 days'
  FROM generate_series(1, 25) AS n;

-- Midnight Meridian: 4 episodes, the first two are free.
INSERT INTO episode (comic_id, number, title, preview_url, access_type, price, status, views_count, created_at)
SELECT 2, n, 'Розділ ' || n, 'previews/midnight-meridian/' || ((n - 1) % 6 + 1),
       CASE WHEN n <= 2 THEN 'free' ELSE 'paid' END, CASE WHEN n <= 2 THEN NULL ELSE 10 END,
       'published', 9000 - n * 900, timestamptz '2025-12-01 10:00:00+00' + (n - 1) * interval '7 days'
  FROM generate_series(1, 4) AS n;

-- Runes of Aeloria: 3 published episodes and a fourth that is approved but scheduled 30 days from now.
INSERT INTO episode (comic_id, number, title, preview_url, access_type, price, status, publish_at, views_count, created_at)
SELECT 3, n, 'Розділ ' || n, 'previews/runes-of-aeloria/' || ((n - 1) % 6 + 1),
       CASE WHEN n = 2 THEN 'paid' ELSE 'free' END, CASE WHEN n = 2 THEN 10 END,
       CASE WHEN n = 4 THEN 'approved' ELSE 'published' END,
       CASE WHEN n = 4 THEN now() + interval '30 days' END,
       CASE WHEN n = 4 THEN 0 ELSE 6000 - n * 700 END,
       timestamptz '2025-12-08 10:00:00+00' + (n - 1) * interval '7 days'
  FROM generate_series(1, 4) AS n;

-- Echoes of the Void: 5 episodes, the first two are free.
INSERT INTO episode (comic_id, number, title, preview_url, access_type, price, status, views_count, created_at)
SELECT 4, n, 'Розділ ' || n, 'previews/echoes-of-the-void/' || ((n - 1) % 6 + 1),
       CASE WHEN n <= 2 THEN 'free' ELSE 'paid' END, CASE WHEN n <= 2 THEN NULL ELSE 10 END,
       'published', 15000 - n * 1200, timestamptz '2025-12-18 10:00:00+00' + (n - 1) * interval '7 days'
  FROM generate_series(1, 5) AS n;

-- Chrono Sovereign: 4 episodes. Episode 3 is paid and hidden; its buyer (reader@) can still read it.
INSERT INTO episode (comic_id, number, title, preview_url, access_type, price, status, is_hidden, views_count, created_at)
SELECT 5, n, 'Розділ ' || n, 'previews/chrono-sovereign/' || ((n - 1) % 6 + 1),
       CASE WHEN n = 3 THEN 'paid' ELSE 'free' END, CASE WHEN n = 3 THEN 10 END,
       'published', n = 3, 3000 - n * 300, timestamptz '2026-01-08 10:00:00+00' + (n - 1) * interval '7 days'
  FROM generate_series(1, 4) AS n;

-- The draft comic has one draft episode.
INSERT INTO episode (comic_id, number, title, preview_url, status, created_at)
VALUES (6, 1, 'Перший ескіз', 'previews/draft-sketchbook/1', 'draft', timestamptz '2026-02-01 10:00:00+00');

-- Pages: 5 to 7 per episode, taken from the 8 page objects of the comic, in a different order for every episode.
INSERT INTO episode_page (episode_id, page_number, storage_key)
SELECT e.id, k, 'pages/' || s.slug || '/' || ((k - 1 + e.number) % 8 + 1)
  FROM episode e
  JOIN (VALUES (1, 'ascend-of-titanblade'), (2, 'midnight-meridian'), (3, 'runes-of-aeloria'),
               (4, 'echoes-of-the-void'), (5, 'chrono-sovereign'), (6, 'draft-sketchbook')) AS s(comic_id, slug)
    ON s.comic_id = e.comic_id
 CROSS JOIN LATERAL generate_series(1, 5 + e.number % 3) AS k;

-- ---------------------------------------------------------------------------
-- Ratings (Ascend averages 4.6), likes and purchases.
-- ---------------------------------------------------------------------------
INSERT INTO reader_comic (user_id, comic_id, rating)
SELECT u.id, r.comic_id, r.rating
  FROM (VALUES
        (1, 1, 5), (1, 2, 5), (1, 3, 4), (1, 4, 5), (1, 5, 4), (1, 6, 5), (1, 7, 4), (1, 8, 5),
        (2, 1, 5), (2, 2, 5), (2, 3, 4), (2, 4, 4),
        (3, 1, 4), (3, 2, 5), (3, 3, 5),
        (4, 1, 5), (4, 2, 4),
        (5, 1, 4)) AS r(comic_id, fan, rating)
  JOIN users u ON u.email = 'fan' || r.fan || '@mataink.local';

-- A few more ratings for the other comics, keyed by (fan, comic).
INSERT INTO reader_comic (user_id, comic_id, rating)
SELECT u.id, r.comic_id, r.rating
  FROM (VALUES (6, 2, 4), (7, 2, 5), (6, 3, 5), (5, 4, 4), (6, 5, 5)) AS r(fan, comic_id, rating)
  JOIN users u ON u.email = 'fan' || r.fan || '@mataink.local'
ON CONFLICT (user_id, comic_id) DO NOTHING;

-- Likes: fans like the first episodes of Ascend (the earlier the episode, the more likes) and a few others.
INSERT INTO reader_episode (user_id, episode_id, is_liked)
SELECT u.id, e.id, true
  FROM (VALUES (1, 1), (2, 1), (3, 1), (4, 1), (5, 1), (6, 1), (7, 1), (8, 1),
               (1, 2), (2, 2), (3, 2), (4, 2), (5, 2),
               (1, 3), (2, 3), (3, 3),
               (1, 4), (2, 4),
               (1, 5)) AS l(fan, number)
  JOIN users u ON u.email = 'fan' || l.fan || '@mataink.local'
  JOIN episode e ON e.comic_id = 1 AND e.number = l.number;

INSERT INTO reader_episode (user_id, episode_id, is_liked)
SELECT u.id, e.id, true
  FROM (VALUES (1, 2, 1), (2, 2, 1), (3, 2, 1), (4, 2, 2), (1, 4, 1), (2, 4, 2), (1, 5, 1)) AS l(fan, comic_id, number)
  JOIN users u ON u.email = 'fan' || l.fan || '@mataink.local'
  JOIN episode e ON e.comic_id = l.comic_id AND e.number = l.number;

-- reader@ bought Ascend episode 2 and the hidden Chrono Sovereign episode 3, and likes Ascend episode 1.
INSERT INTO reader_episode (user_id, episode_id, purchased_at, price_paid)
SELECT u.id, e.id, timestamptz '2026-01-10 12:00:00+00', 10
  FROM users u
  JOIN episode e ON (e.comic_id = 1 AND e.number = 2) OR (e.comic_id = 5 AND e.number = 3)
 WHERE u.email = 'reader@mataink.local';

INSERT INTO reader_episode (user_id, episode_id, is_liked)
SELECT u.id, e.id, true
  FROM users u JOIN episode e ON e.comic_id = 1 AND e.number = 1
 WHERE u.email = 'reader@mataink.local';

-- The matching ledger of the two purchases (reader@ started with 120 C).
INSERT INTO fin_transaction (user_id, type, coins, status, episode_id, created_at)
SELECT u.id, 'purchase', -10, 'completed', e.id, timestamptz '2026-01-10 12:00:00+00'
  FROM users u
  JOIN episode e ON (e.comic_id = 1 AND e.number = 2) OR (e.comic_id = 5 AND e.number = 3)
 WHERE u.email = 'reader@mataink.local';

COMMIT;
