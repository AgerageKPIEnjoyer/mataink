# MataInk

Онлайн-бібліотека коміксів: React SPA (`client/`), Express REST API (`server/`), спільні типи й правила валідації
(`shared/`), PostgreSQL 18 (`db/`). Вимоги: `docs/requirements.md`, модель даних: `docs/data-model.md`,
опис API: `docs/api/openapi.yaml`.

## Запуск для розробки

Потрібні Node.js 24 LTS і Docker.

```sh
cp .env.example .env          # PowerShell: Copy-Item .env.example .env
npm install
docker compose up -d --wait db storage mail
npm run seed:media            # лише з тестовими даними: зображення для db/init/99_dev_seed.sql
npm run dev -w server         # API: http://localhost:3000
npm run dev -w client         # в іншому терміналі: http://localhost:5173
```

`.env` не комітиться. Значення описані в `.env.example`; без `DATABASE_URL` і `JWT_SECRET` API не запуститься.

Журнал подій API пишеться в консоль і в `server/logs/app.log` (змінна `LOG_DIR`).

За зворотним проксі (nginx) задайте `TRUST_PROXY=1`, інакше обмеження частоти запитів буде спільним для всіх
відвідувачів. HTTPS забезпечує проксі; із `NODE_ENV=production` cookie токена оновлення передається лише через HTTPS.

## Перевірки

```sh
npm run typecheck
npm run lint
npm test                      # потрібен контейнер db: docker compose up -d --wait db
npm run test:storage          # потрібен контейнер storage
```

`npm test` перестворює окрему базу `mataink_test` зі скриптів `db/init/` (без тестових даних розробки) та
тимчасову базу `mataink_seed_test` для перевірки `99_dev_seed.sql`. База розробки не змінюється.

## Перестворення бази даних

Скрипти `db/init/` виконуються лише тоді, коли том бази порожній. Після їх зміни перестворіть том.
**Усі дані бази розробки буде видалено;** файли у сховищі (`storage`) залишаються.

```sh
docker compose rm -sf db
docker volume rm mataink_db_data
docker compose up -d --wait db
npm run seed:media            # завантажує зображення тестових даних у сховище (можна повторювати)
```

| Скрипт | Вміст |
|---|---|
| `01_schema.sql` | схема (18 таблиць) |
| `02_reference_data.sql` | жанри та пакети монет |
| `03_moderator.sql` | службовий обліковий запис модератора |
| `99_dev_seed.sql` | **лише для розробки:** тестові комікси, епізоди, оцінки, вподобання, купівлі |

`99_dev_seed.sql` не додає модератора Pedro: його створює `03_moderator.sql`. Оскільки виконуються всі файли каталогу,
у справжньому розгортанні `99_dev_seed.sql` монтувати не слід.

## Тестові медіафайли

`npm run seed:media` читає з бази всі ключі зображень (обкладинки, превʼю, сторінки), створює відро, якщо його немає,
і завантажує відсутні файли. Повторний запуск нічого не псує; `--force` завантажує файли заново.

Без `dev-assets/` скрипт сам малює PNG (кожен файл свого кольору, з номером сторінки). Щоб використати власні зображення,
покладіть їх у `dev-assets/` (каталог не комітиться):

```text
dev-assets/covers/<slug>.(jpg|png|webp)     обкладинки: ascend-of-titanblade, midnight-meridian, runes-of-aeloria,
                                            echoes-of-the-void, chrono-sovereign, draft-sketchbook
dev-assets/pages/*.(jpg|png|webp)           сторінки епізодів (за алфавітом; використовуються по колу)
dev-assets/previews/*.(jpg|png|webp)        необовʼязково: превʼю епізодів
```

## Dev accounts

**Лише для локальної розробки.** Паролі опубліковано в репозиторії, тому перед будь-яким розгортанням, доступним
іншим людям, замініть хеш модератора в `db/init/03_moderator.sql` і не використовуйте `99_dev_seed.sql`:
`node scripts/hash-password.mjs "<новий пароль>"` (і не записуйте новий пароль у репозиторій).

| Роль | E-mail | Пароль | Нікнейм |
|---|---|---|---|
| Модератор | `moderator@mataink.local` | `Moderator2026` | Pedro |
| Авторка (читачка з авторським профілем, 300 C) | `emilia@mataink.local` | `Emilia2026` | Emilia |
| Читач, який купив два епізоди (100 C) | `reader@mataink.local` | `Reader2026` | Reader |
| Читачі для оцінок і вподобань | `fan1@mataink.local` … `fan8@mataink.local` | `Reader2026` | Fan1 … Fan8 |

Звичайний обліковий запис читача можна створити на сторінці реєстрації.

## База даних і словник для пошуку

Повнотекстовий пошук українською використовує словник Hunspell (`uk_en`, див. `db/Dockerfile`). PostgreSQL
завантажує його в памʼять **кожного зʼєднання** при першому використанні. Виміряно на PostgreSQL 18 у контейнері:

| Показник | Значення |
|---|---|
| Перший запит із `uk_en` на новому зʼєднанні | ≈ 0,9 с (наступні — ≈ 2 мс) |
| Памʼять процесу зʼєднання до / після завантаження | 14,7 МБ / 82,8 МБ (≈ +68 МБ на зʼєднання) |
| Прогрів усіх 5 зʼєднань пулу при старті API (паралельно) | ≈ 3,9 с на цьому комп’ютері (пишеться в журнал: `db_connected`, `warmUpMs`) |

Тому розмір пулу обмежено (`PG_POOL_MAX`, за замовчуванням 5; найбільше ≈ 340 МБ під словник), кожне нове зʼєднання
одразу «прогрівається» запитом `to_tsvector('uk_en', …)`, а при старті API відкриває й прогріває весь пул
(час прогріву пишеться в журнал). Простоювані зʼєднання не закриваються, щоб не втрачати словник.
