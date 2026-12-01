# Модель даних MataInk (PostgreSQL 18+)

> **Джерело** — пояснювальна записка, розділ 3.3, таблиці 3.1–3.18 та ER-діаграма (рис. 3.4, покладіть файл діаграми в `docs/er-diagram.drawio`). Розділи 1–5.1 цього файлу
> відтворюють записку; розділ 5.2 і розділ 6 — **пропозиції для реалізації (не з записки)**, позначені явно. Якщо щось суперечить записці — переважає записка.
>
> Схема створюється **один раз** SQL-скриптами `db/init/` при першому запуску контейнера БД. Зміни після цього — лише через явне повідомлення,
> як перестворити базу. Зображення в БД не зберігаються — лише ключі об’єктів у S3-сумісному сховищі.

## 1. Загальні принципи

- Роль «Зареєстрований читач» / «Модератор» — поле `users.role` (`reader` | `moderator`, за замовчуванням `reader`). Роль «Автор» — наявність рядка в `author_profile` (автор зберігає можливості читача).
- Складений зовнішній ключ `author_profile(user_id, role)` → `users(id, role)` (з `role = 'reader'`) не допускає авторського профілю в модератора. `comic.owner_id` → `author_profile.user_id` гарантує, що власник твору — автор.
- Дрібні дані зведено в основні сутності: бібліотека й оцінки — `reader_comic`; доступ (купівля), прогрес читання, вподобання — `reader_episode`.
- Правки вже опублікованих творів/епізодів (обкладинка, назва, анотація, жанри, зображення) зберігаються в `revision`, `revision_genre`, `revision_page` і застосовуються до основних таблиць лише після схвалення модератором; до цього читачі бачать попередню схвалену версію. Інші зміни (зокрема ціна епізоду) застосовуються одразу.
- Придбаний епізод не видаляється, а приховується (`episode.is_hidden`). Повне видалення — лише без придбань.
- Журнал `moderation_audit` не підлягає редагуванню та видаленню (захищено тригером).

## 2. Таблиці (18)


### 2.1 `users` — користувачі

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `id` | PK | `serial` | ідентифікатор користувача |
| `email` |  | `varchar(255)` | електронна пошта; унікальна без урахування регістру |
| `password_hash` |  | `varchar(60)` | хеш пароля за алгоритмом bcrypt |
| `nickname` |  | `varchar(30)` | нікнейм (унікальний, 3–30 символів) |
| `avatar_url` |  | `varchar(500)` | посилання на аватар (може бути порожнім) |
| `role` |  | `varchar(16)` | роль облікового запису: reader або moderator (за замовчуванням reader) |
| `balance` |  | `int` | баланс у монетах |
| `failed_login_count` |  | `smallint` | кількість послідовних невдалих спроб входу |
| `locked_until` |  | `timestamptz` | час, до якого вхід заблоковано (після 5 невдалих спроб – 15 хвилин) |
| `created_at` |  | `timestamptz` | дата й час реєстрації |

### 2.2 `author_profile` — авторські профілі

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `user_id` | PK, FK | `int` | посилання на users.id (первинний ключ); наявність запису означає роль «Автор»; поле також входить до складеного зовнішнього ключа (user_id, role) |
| `role` | FK | `varchar(16)` | службове поле зі значенням reader; разом з user_id утворює складений зовнішній ключ на users(id, role), який не допускає авторського профілю в модератора |
| `bio` |  | `text` | анотація про автора |
| `social_links` |  | `text` | посилання на соціальні мережі |
| `earned_coins` |  | `int` | баланс накопичених монет автора (облікова величина, виплата не передбачена) |
| `created_at` |  | `timestamptz` | дата активації авторського профілю |

### 2.3 `refresh_token` — токени оновлення

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `id` | PK | `serial` | ідентифікатор запису |
| `user_id` | FK | `int` | посилання на users.id |
| `token_hash` |  | `varchar(64)` | хеш токена оновлення (сам токен у БД не зберігається) |
| `device_info` |  | `varchar(200)` | опис пристрою або браузера, з якого виконано вхід |
| `created_at` |  | `timestamptz` | час видачі токена |
| `expires_at` |  | `timestamptz` | час завершення дії токена |
| `revoked` |  | `boolean` | ознака відкликання токена |

### 2.4 `genre` — довідник жанрів

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `id` | PK | `serial` | ідентифікатор жанру |
| `name` |  | `varchar(50)` | назва жанру українською мовою (унікальна) |

### 2.5 `comic` — твори (проєкти)

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `id` | PK | `serial` | ідентифікатор твору |
| `owner_id` | FK | `int` | посилання на author_profile.user_id (автор-власник) |
| `title` |  | `varchar(100)` | назва твору (до 100 символів, українською або англійською; допускаються літери української та англійської абеток, цифри, пробіли та розділові знаки) |
| `synopsis` |  | `text` | анотація твору (допустимі символи – як для назви твору) |
| `cover_url` |  | `varchar(500)` | ключ або посилання на обкладинку |
| `status` |  | `varchar(16)` | статус проєкту: draft або published |
| `purchases_blocked` |  | `boolean` | ознака блокування нових купівль за твором, яку модератор встановлює лише в разі серйозних порушень (наприклад, плагіату); раніше придбаний доступ зберігається |
| `is_hidden` |  | `boolean` | ознака приховування з каталогу (за наявності придбань) |
| `search_vector` |  | `tsvector` | вектор повнотекстового пошуку за назвою, авторами та анотацією (GIN-індекс) |
| `created_at` |  | `timestamptz` | дата створення |

### 2.6 `comic_genre` — зв’язок творів і жанрів

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `comic_id` | PK, FK | `int` | посилання на comic.id; частина складеного первинного ключа |
| `genre_id` | PK, FK | `int` | посилання на genre.id; частина складеного первинного ключа; для твору допускається від 1 до 3 жанрів |

### 2.7 `comic_credit` — список авторів твору

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `id` | PK | `serial` | ідентифікатор запису |
| `comic_id` | FK | `int` | посилання на comic.id |
| `person_name` |  | `varchar(100)` | ім’я або псевдонім учасника |
| `credit_role` |  | `varchar(50)` | роль учасника (сценарист, художник тощо) |

### 2.8 `episode` — епізоди

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `id` | PK | `serial` | ідентифікатор епізоду |
| `comic_id` | FK | `int` | посилання на comic.id |
| `number` |  | `int` | порядковий номер епізоду (унікальний у межах твору) |
| `title` |  | `varchar(100)` | назва епізоду (до 100 символів; допустимі символи – як для назви твору) |
| `preview_url` |  | `varchar(500)` | ключ прев’ю в об’єктному сховищі |
| `access_type` |  | `varchar(8)` | тип доступу: free або paid |
| `price` |  | `smallint` | вартість у монетах (для платних – від 1 до 100, CHECK) |
| `status` |  | `varchar(24)` | статус: draft, on_moderation, approved, published, returned, rejected |
| `publish_at` |  | `timestamptz` | запланована дата публікації (може бути порожньою) |
| `views_count` |  | `int` | лічильник переглядів |
| `is_hidden` |  | `boolean` | ознака приховування епізоду з каталогу замість видалення, якщо його вже придбано; видалення придбаного епізоду заборонено |
| `created_at` |  | `timestamptz` | дата створення |

### 2.9 `episode_page` — сторінки епізоду

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `id` | PK | `serial` | ідентифікатор сторінки |
| `episode_id` | FK | `int` | посилання на episode.id |
| `page_number` |  | `int` | номер сторінки (унікальний у межах епізоду) |
| `storage_key` |  | `varchar(500)` | ключ об’єкта із зображенням у S3-сумісному сховищі |

### 2.10 `reader_comic` — зв’язок користувача з твором (бібліотека та оцінки)

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `user_id` | PK, FK | `int` | посилання на users.id; частина складеного первинного ключа |
| `comic_id` | PK, FK | `int` | посилання на comic.id; частина складеного первинного ключа |
| `in_library` |  | `boolean` | ознака наявності твору в особистій бібліотеці |
| `added_at` |  | `timestamptz` | дата додавання до бібліотеки (може бути порожньою) |
| `rating` |  | `smallint` | оцінка від 1 до 5 (може бути порожньою); одна оцінка на користувача |

### 2.11 `reader_episode` — зв’язок користувача з епізодом (доступ, прогрес, вподобання)

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `user_id` | PK, FK | `int` | посилання на users.id; частина складеного первинного ключа |
| `episode_id` | PK, FK | `int` | посилання на episode.id; частина складеного первинного ключа |
| `purchased_at` |  | `timestamptz` | дата купівлі епізоду (порожнє, якщо епізод не придбано) |
| `price_paid` |  | `smallint` | сплачена вартість у монетах (для придбаних епізодів) |
| `scroll_position` |  | `int` | позиція прокрутки в межах епізоду (прогрес читання) |
| `is_liked` |  | `boolean` | ознака вподобання епізоду |
| `last_viewed_at` |  | `timestamptz` | час останнього зарахованого перегляду; лічильник views_count збільшується не частіше одного разу на 24 години (для гостя – у межах сесії, без запису в БД) |
| `updated_at` |  | `timestamptz` | час останньої зміни запису |

### 2.12 `coin_package` — пакети монет

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `id` | PK | `serial` | ідентифікатор пакета |
| `coins` |  | `int` | кількість монет у пакеті |
| `price_uah` |  | `numeric(10,2)` | ціна пакета в гривнях (UAH) |
| `is_active` |  | `boolean` | ознака доступності пакета |

### 2.13 `fin_transaction` — фінансові транзакції

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `id` | PK | `bigserial` | ідентифікатор транзакції |
| `user_id` | FK | `int` | посилання на users.id |
| `type` |  | `varchar(10)` | тип: top_up (поповнення) або purchase (купівля епізоду) |
| `coins` |  | `int` | зміна балансу в монетах (додатна або від’ємна) |
| `amount_uah` |  | `numeric(10,2)` | сума платежу в гривнях (для поповнень; для купівель порожнє) |
| `package_id` | FK | `int` | посилання на coin_package.id (для поповнень) |
| `episode_id` | FK | `int` | посилання на episode.id (для купівель) |
| `status` |  | `varchar(10)` | статус: pending, completed або failed |
| `provider_payment_id` |  | `varchar(100)` | ідентифікатор платежу в шлюзі (унікальний індекс; не допускає повторного зарахування) |
| `created_at` |  | `timestamptz` | дата й час операції |

### 2.14 `moderation_audit` — журнал аудиту модерації

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `id` | PK | `serial` | ідентифікатор запису |
| `moderator_id` | FK | `int` | посилання на users.id (модератор) |
| `comic_id` | FK | `int` | посилання на comic.id |
| `episode_id` | FK | `int` | посилання на episode.id (може бути порожнім) |
| `revision_id` | FK | `int` | посилання на revision.id (порожнє, якщо вердикт стосується нового подання, а не правки опублікованого контенту) |
| `action` |  | `varchar(24)` | дія: approved, returned, rejected або purchases_blocked |
| `comment` |  | `text` | коментар для автора (обов’язковий для returned і rejected) |
| `created_at` |  | `timestamptz` | дата й час дії; запис не підлягає редагуванню та видаленню (захищено тригером) |

### 2.15 `notification` — сповіщення

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `id` | PK | `serial` | ідентифікатор сповіщення |
| `user_id` | FK | `int` | посилання на users.id (отримувач) |
| `type` |  | `varchar(16)` | тип: moderation, new_episode або payment |
| `message` |  | `text` | текст сповіщення |
| `is_read` |  | `boolean` | ознака прочитання |
| `created_at` |  | `timestamptz` | дата створення |
| `emailed_at` |  | `timestamptz` | час надсилання e-mail (порожнє, якщо не надсилалося) |

### 2.16 `revision` — правки опублікованого контенту

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `id` | PK | `serial` | ідентифікатор правки |
| `comic_id` | FK | `int` | посилання на comic.id (для правки твору; порожнє для правки епізоду) |
| `episode_id` | FK | `int` | посилання на episode.id (для правки епізоду; порожнє для правки твору); рівно одне з полів comic_id та episode_id заповнене (CHECK) |
| `title` |  | `varchar(100)` | нова назва (порожнє, якщо не змінюється; допустимі символи – як для comic.title) |
| `synopsis` |  | `text` | нова анотація твору (порожнє, якщо не змінюється; лише для правки твору; допустимі символи – як для comic.title) |
| `image_url` |  | `varchar(500)` | ключ нової обкладинки (для правки твору) або прев’ю (для правки епізоду); порожнє, якщо не змінюється |
| `status` |  | `varchar(16)` | статус: on_moderation, applied, returned або rejected; для одного елемента допускається не більше однієї правки зі статусом on_moderation |
| `created_at` |  | `timestamptz` | дата й час подання правки |

### 2.17 `revision_genre` — жанри правки твору

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `revision_id` | PK, FK | `int` | посилання на revision.id; частина складеного первинного ключа (revision_id, genre_id) |
| `genre_id` | PK, FK | `int` | посилання на genre.id; частина складеного первинного ключа (revision_id, genre_id); якщо для правки немає жодного рядка, жанри не змінюються; допускається від 1 до 3 жанрів |

### 2.18 `revision_page` — сторінки правки епізоду

| Поле | Ключ | Тип | Опис |
|---|---|---|---|
| `id` | PK | `serial` | ідентифікатор запису |
| `revision_id` | FK | `int` | посилання на revision.id |
| `page_number` |  | `int` | номер сторінки (унікальний у межах правки) |
| `storage_key` |  | `varchar(500)` | ключ об’єкта із зображенням у S3-сумісному сховищі; після схвалення замінює сторінки епізоду (episode_page) |

## 3. Зв’язки (зовнішні ключі)

| З таблиці.поле | → | На таблицю.поле | Примітка |
|---|---|---|---|
| `author_profile.user_id` | → | `users.id` | PK = FK, 1:1 |
| `author_profile(user_id, role)` | → | `users(id, role)` | складений FK; `role` = `reader` |
| `refresh_token.user_id` | → | `users.id` | |
| `comic.owner_id` | → | `author_profile.user_id` | власник — автор |
| `comic_genre.comic_id` / `genre_id` | → | `comic.id` / `genre.id` | зв’язок M:N, 1–3 жанри |
| `comic_credit.comic_id` | → | `comic.id` | |
| `episode.comic_id` | → | `comic.id` | |
| `episode_page.episode_id` | → | `episode.id` | |
| `reader_comic.user_id` / `comic_id` | → | `users.id` / `comic.id` | PK (user_id, comic_id) |
| `reader_episode.user_id` / `episode_id` | → | `users.id` / `episode.id` | PK (user_id, episode_id) |
| `fin_transaction.user_id` | → | `users.id` | |
| `fin_transaction.package_id` | → | `coin_package.id` | лише поповнення |
| `fin_transaction.episode_id` | → | `episode.id` | лише купівлі |
| `moderation_audit.moderator_id` | → | `users.id` | |
| `moderation_audit.comic_id` / `episode_id` / `revision_id` | → | `comic.id` / `episode.id` / `revision.id` | `episode_id`, `revision_id` можуть бути порожніми |
| `notification.user_id` | → | `users.id` | |
| `revision.comic_id` / `episode_id` | → | `comic.id` / `episode.id` | рівно одне заповнене |
| `revision_genre.revision_id` / `genre_id` | → | `revision.id` / `genre.id` | PK (revision_id, genre_id) |
| `revision_page.revision_id` | → | `revision.id` | |

## 4. Допустимі значення (enum-поля, зберігаються як `varchar` + `CHECK`)

| Поле | Значення |
|---|---|
| `users.role` | `reader`, `moderator` |
| `comic.status` | `draft`, `published` |
| `episode.access_type` | `free`, `paid` |
| `episode.status` | `draft`, `on_moderation`, `approved`, `published`, `returned`, `rejected` |
| `fin_transaction.type` | `top_up`, `purchase` |
| `fin_transaction.status` | `pending`, `completed`, `failed` |
| `moderation_audit.action` | `approved`, `returned`, `rejected`, `purchases_blocked` |
| `notification.type` | `moderation`, `new_episode`, `payment` |
| `revision.status` | `on_moderation`, `applied`, `returned`, `rejected` |

## 5. Обмеження та індекси

### 5.1 Прямо вказані в записці
- `users.email` — унікальний **без урахування регістру**; `users.nickname` — унікальний, 3–30 символів.
- `episode.price` — `CHECK`: для платного епізоду від 1 до 100; `episode(comic_id, number)` — унікальна пара.
- `episode_page(episode_id, page_number)` та `revision_page(revision_id, page_number)` — унікальні пари.
- `reader_comic.rating` — від 1 до 5 або порожнє. `comic_genre` і `revision_genre` — від 1 до 3 жанрів на твір/правку.
- `fin_transaction.provider_payment_id` — унікальний індекс (захист від повторного зарахування).
- `revision` — `CHECK`: рівно одне з `comic_id`, `episode_id` заповнене; для одного елемента не більше однієї правки зі статусом `on_moderation`.
- `moderation_audit` — заборона UPDATE/DELETE тригером; `comment` обов’язковий для `returned` і `rejected`.
- `comic.search_vector` — GIN-індекс (пошук за назвою, авторами й анотацією).
- Атомарна купівля: списання `users.balance`, запис у `fin_transaction` і `reader_episode.purchased_at` — в одній транзакції; повтор запиту не списує вдруге.

### 5.2 Пропозиції для реалізації (не з записки, обговорити перед застосуванням)
- PostgreSQL вимагає `UNIQUE (id, role)` на `users`, щоб на нього міг посилатися складений зовнішній ключ `author_profile(user_id, role)`. Це технічна вимога DDL, а не зміна моделі; `author_profile.role` — `CHECK (role = 'reader')`, за замовчуванням `reader`.
- Унікальність e-mail: унікальний індекс на `lower(email)` (або тип `citext`). Нікнейм: унікальність без урахування регістру (застосовано: індекс `users_nickname_lower_key` на `lower(nickname)`).
- `users.balance`: `CHECK (balance >= 0)`, за замовчуванням 0. `failed_login_count` за замовчуванням 0.
- Часткові унікальні індекси для правок: `UNIQUE (comic_id) WHERE status = 'on_moderation'` та `UNIQUE (episode_id) WHERE status = 'on_moderation'`.
- Кількість жанрів (1–3) перевіряти в сервісі та, за потреби, відкладеним тригером (звичайний `CHECK` не підходить).
- Індекси для основних запитів: `episode(comic_id, status)`, `fin_transaction(user_id, created_at DESC)`, `notification(user_id, is_read)`, `refresh_token(token_hash)` (унікальний), `reader_comic(user_id) WHERE in_library`, `comic(owner_id)`.
- Значення за замовчуванням `now()` для `created_at`; булеві поля (`is_hidden`, `purchases_blocked`, `revoked`, `is_read`, `is_liked`, `in_library`, `is_active`) — `NOT NULL DEFAULT false` (крім `is_active` — `true`).
- `search_vector` оновлюється тригером при зміні `comic` і `comic_credit`; конфігурації: вбудована `english` і `ukrainian` на основі словника Hunspell (файли словника встановлюються в `db/Dockerfile`).
- Типи `serial`/`bigserial` залишено як у записці; при бажанні можна замінити на `GENERATED ALWAYS AS IDENTITY`.

## 6. Початкові дані

Скрипти ініціалізації (порядок виконання — за номером у назві):

| Файл | Вміст |
|---|---|
| `db/init/01_schema.sql` | усі 18 таблиць, обмеження, індекси, тригери |
| `db/init/02_reference_data.sql` | жанри, пакети монет |
| `db/init/03_moderator.sql` | службовий обліковий запис модератора (хеш пароля згенеровано скриптом у `scripts/`) |
| `db/init/99_dev_seed.sql` | тестові дані для розробки (не для демонстрації в production) |

**Жанри** (довідник, українською): Бойовик, Супергерої, Фентезі, Пригоди, Нуар, Містика, Наукова фантастика, Романтика.

**Пакети монет** (значення з макета 4.8; ціни задаються лише на сервері): 100 C — 50 UAH, 500 C — 200 UAH («Популярний»), 1000 C — 350 UAH.

**Тестові дані, узгоджені з макетами** (для `99_dev_seed.sql`):
- Читач-автор **Emilia** (баланс 300 C); модератор **Pedro** — його створює `03_moderator.sql`, тому `99_dev_seed.sql` не повинен додавати його повторно.
- Твори (власник — Emilia; автори в `comic_credit`):
  Ascend of Titanblade — Rebecca Wilson, Tim Hook (Бойовик, Супергерої; 24 опубліковані епізоди, епізод 25 на модерації);
  Midnight Meridian — Jonathan Vance (Нуар, Містика);
  Runes of Aeloria — Elina Thorne (Фентезі, Пригоди);
  Echoes of the Void — Kaelen Cross (Наукова фантастика, Містика);
  Chrono Sovereign — Marcus Cole, Jen Larson (Фентезі, Наукова фантастика).
- Епізоди Ascend of Titanblade: 1 і 3 — безкоштовні, 2 і 4 — платні по 10 C (макет 4.5); черга модерації — 15 позицій (макет 4.11).
