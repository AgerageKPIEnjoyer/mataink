# MataInk

Онлайн-бібліотека коміксів: React SPA (`client/`), Express REST API (`server/`), спільні типи й правила валідації
(`shared/`), PostgreSQL 18 (`db/`). Вимоги: `docs/requirements.md`, модель даних: `docs/data-model.md`,
опис API: `docs/api/openapi.yaml`.

## Запуск для розробки

Потрібні Node.js 22 LTS (22.22 або новіша) і Docker.

```sh
cp .env.example .env          # PowerShell: Copy-Item .env.example .env
npm install
docker compose up -d --wait db storage mail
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

`npm test` перестворює окрему базу `mataink_test` зі скриптів `db/init/` (без тестових даних розробки).
База розробки не змінюється.

## Перестворення бази даних

Скрипти `db/init/` виконуються лише тоді, коли том бази порожній. Після їх зміни перестворіть том.
**Усі дані бази розробки буде видалено;** файли у сховищі (`storage`) залишаються.

```sh
docker compose rm -sf db
docker volume rm mataink_db_data
docker compose up -d --wait db
```

| Скрипт | Вміст |
|---|---|
| `01_schema.sql` | схема (18 таблиць) |
| `02_reference_data.sql` | жанри та пакети монет |
| `03_moderator.sql` | службовий обліковий запис модератора |

Майбутній `99_dev_seed.sql` не повинен повторно додавати модератора Pedro: його створює `03_moderator.sql`.

## Dev accounts

**Лише для локальної розробки.** Пароль опубліковано в репозиторії, тому перед будь-яким розгортанням, доступним
іншим людям, замініть хеш у `db/init/03_moderator.sql`:
`node scripts/hash-password.mjs "<новий пароль>"` (і не записуйте новий пароль у репозиторій).

| Роль | E-mail | Пароль | Нікнейм |
|---|---|---|---|
| Модератор | `moderator@mataink.local` | `Moderator2026` | Pedro |

Обліковий запис читача створюється через сторінку реєстрації.
