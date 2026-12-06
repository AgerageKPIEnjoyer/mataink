-- MataInk schema (PostgreSQL 18+). Source: docs/data-model.md (18 tables).
-- Runs once, on first start of the db container. Changes take effect only after the database volume is
-- recreated (see README.md, "Перестворення бази даних").
--
-- Notes:
--   * Enum-like fields are varchar + CHECK, as in the data model.
--   * Items marked "[5.2]" come from section 5.2 of the data model (implementation proposals, not from the explanatory note).
--   * Format of title/synopsis (letters, digits, punctuation, no emoji) is validated by the API (zod), not by the database.

BEGIN;

-- ---------------------------------------------------------------------------
-- Full-text search configuration: English (built-in stemmer) + Ukrainian (Hunspell).
-- ukrainian.dict / ukrainian.affix are installed by db/Dockerfile.
-- Query with: websearch_to_tsquery('uk_en', $1)
-- ---------------------------------------------------------------------------
CREATE TEXT SEARCH DICTIONARY ukrainian_hunspell (
    TEMPLATE = ispell,
    DictFile = ukrainian,
    AffFile  = ukrainian
);

CREATE TEXT SEARCH CONFIGURATION uk_en (COPY = simple);

ALTER TEXT SEARCH CONFIGURATION uk_en
    ALTER MAPPING FOR asciiword, asciihword, hword_asciipart
    WITH english_stem;

-- Words with non-ASCII letters: Hunspell first; unknown words fall through to "simple".
ALTER TEXT SEARCH CONFIGURATION uk_en
    ALTER MAPPING FOR word, hword, hword_part
    WITH ukrainian_hunspell, simple;

-- ---------------------------------------------------------------------------
-- 2.1 users
-- ---------------------------------------------------------------------------
CREATE TABLE users (
    id                 serial       PRIMARY KEY,
    email              varchar(255) NOT NULL,
    password_hash      varchar(60)  NOT NULL,
    nickname           varchar(30)  NOT NULL,
    avatar_url         varchar(500),
    role               varchar(16)  NOT NULL DEFAULT 'reader',
    balance            int          NOT NULL DEFAULT 0,
    failed_login_count smallint     NOT NULL DEFAULT 0,
    locked_until       timestamptz,
    created_at         timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT users_role_chk     CHECK (role IN ('reader', 'moderator')),
    CONSTRAINT users_nickname_chk CHECK (char_length(nickname) BETWEEN 3 AND 30),
    CONSTRAINT users_balance_chk  CHECK (balance >= 0),                 -- [5.2]
    -- [5.2] technical: target of the composite FK author_profile(user_id, role)
    CONSTRAINT users_id_role_key  UNIQUE (id, role)
);
-- e-mail and nickname are unique case-insensitively (the API branches on these index names)
CREATE UNIQUE INDEX users_email_lower_key    ON users (lower(email));
CREATE UNIQUE INDEX users_nickname_lower_key ON users (lower(nickname));  -- [5.2]

-- ---------------------------------------------------------------------------
-- 2.2 author_profile  (a row = the "Author" role; moderators cannot have one)
-- ---------------------------------------------------------------------------
CREATE TABLE author_profile (
    user_id       int         PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    role          varchar(16) NOT NULL DEFAULT 'reader',
    bio           text,
    social_links  text,
    earned_coins  int         NOT NULL DEFAULT 0,
    created_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT author_profile_role_chk   CHECK (role = 'reader'),
    CONSTRAINT author_profile_earned_chk CHECK (earned_coins >= 0),
    CONSTRAINT author_profile_user_role_fk
        FOREIGN KEY (user_id, role) REFERENCES users (id, role)
);

-- ---------------------------------------------------------------------------
-- 2.3 refresh_token
-- ---------------------------------------------------------------------------
CREATE TABLE refresh_token (
    id          serial       PRIMARY KEY,
    user_id     int          NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash  varchar(64)  NOT NULL,
    device_info varchar(200),
    created_at  timestamptz  NOT NULL DEFAULT now(),
    expires_at  timestamptz  NOT NULL,
    revoked     boolean      NOT NULL DEFAULT false,
    CONSTRAINT refresh_token_hash_key UNIQUE (token_hash)               -- [5.2]
);
CREATE INDEX refresh_token_user_idx ON refresh_token (user_id);

-- ---------------------------------------------------------------------------
-- 2.4 genre
-- ---------------------------------------------------------------------------
CREATE TABLE genre (
    id   serial      PRIMARY KEY,
    name varchar(50) NOT NULL,
    CONSTRAINT genre_name_key UNIQUE (name)
);

-- ---------------------------------------------------------------------------
-- 2.5 comic
-- ---------------------------------------------------------------------------
CREATE TABLE comic (
    id                serial       PRIMARY KEY,
    owner_id          int          NOT NULL REFERENCES author_profile (user_id),
    title             varchar(100) NOT NULL,
    synopsis          text         NOT NULL DEFAULT '',
    cover_url         varchar(500),
    status            varchar(16)  NOT NULL DEFAULT 'draft',
    purchases_blocked boolean      NOT NULL DEFAULT false,
    is_hidden         boolean      NOT NULL DEFAULT false,
    search_vector     tsvector,
    created_at        timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT comic_status_chk   CHECK (status IN ('draft', 'published')),
    CONSTRAINT comic_title_chk    CHECK (btrim(title) <> ''),
    CONSTRAINT comic_synopsis_chk CHECK (char_length(synopsis) <= 2000)
);
CREATE INDEX comic_owner_idx         ON comic (owner_id);                -- [5.2]
CREATE INDEX comic_search_vector_idx ON comic USING gin (search_vector);

-- ---------------------------------------------------------------------------
-- 2.6 comic_genre  (1-3 genres per comic; the maximum is enforced by trigger, the minimum by the service)
-- ---------------------------------------------------------------------------
CREATE TABLE comic_genre (
    comic_id int NOT NULL REFERENCES comic (id) ON DELETE CASCADE,
    genre_id int NOT NULL REFERENCES genre (id),
    PRIMARY KEY (comic_id, genre_id)
);
CREATE INDEX comic_genre_genre_idx ON comic_genre (genre_id);            -- genre filter in search

-- ---------------------------------------------------------------------------
-- 2.7 comic_credit
-- ---------------------------------------------------------------------------
CREATE TABLE comic_credit (
    id          serial       PRIMARY KEY,
    comic_id    int          NOT NULL REFERENCES comic (id) ON DELETE CASCADE,
    person_name varchar(100) NOT NULL,
    credit_role varchar(50)  NOT NULL,
    CONSTRAINT comic_credit_name_chk CHECK (btrim(person_name) <> '')
);
CREATE INDEX comic_credit_comic_idx ON comic_credit (comic_id);

-- ---------------------------------------------------------------------------
-- 2.8 episode
--   price: NULL for free episodes, 1..100 for paid ones.
-- ---------------------------------------------------------------------------
CREATE TABLE episode (
    id          serial       PRIMARY KEY,
    comic_id    int          NOT NULL REFERENCES comic (id) ON DELETE CASCADE,
    number      int          NOT NULL,
    title       varchar(100) NOT NULL,
    preview_url varchar(500),
    access_type varchar(8)   NOT NULL DEFAULT 'free',
    price       smallint,
    status      varchar(24)  NOT NULL DEFAULT 'draft',
    publish_at  timestamptz,
    views_count int          NOT NULL DEFAULT 0,
    is_hidden   boolean      NOT NULL DEFAULT false,
    created_at  timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT episode_comic_number_key UNIQUE (comic_id, number),
    CONSTRAINT episode_number_chk       CHECK (number > 0),
    CONSTRAINT episode_title_chk        CHECK (btrim(title) <> ''),
    CONSTRAINT episode_access_chk       CHECK (access_type IN ('free', 'paid')),
    CONSTRAINT episode_price_chk        CHECK (
        (access_type = 'free' AND price IS NULL)
        -- "price IS NOT NULL" is explicit: a NULL price would make BETWEEN unknown, and a CHECK accepts unknown.
        OR (access_type = 'paid' AND price IS NOT NULL AND price BETWEEN 1 AND 100)
    ),
    CONSTRAINT episode_status_chk       CHECK (
        status IN ('draft', 'on_moderation', 'approved', 'published', 'returned', 'rejected')
    ),
    CONSTRAINT episode_views_chk        CHECK (views_count >= 0)
);
CREATE INDEX episode_comic_status_idx ON episode (comic_id, status);     -- [5.2]

-- ---------------------------------------------------------------------------
-- 2.9 episode_page
-- ---------------------------------------------------------------------------
CREATE TABLE episode_page (
    id          serial       PRIMARY KEY,
    episode_id  int          NOT NULL REFERENCES episode (id) ON DELETE CASCADE,
    page_number int          NOT NULL,
    storage_key varchar(500) NOT NULL,
    CONSTRAINT episode_page_number_key UNIQUE (episode_id, page_number),
    CONSTRAINT episode_page_number_chk CHECK (page_number > 0)
);

-- ---------------------------------------------------------------------------
-- 2.10 reader_comic  (library + rating)
-- ---------------------------------------------------------------------------
CREATE TABLE reader_comic (
    user_id    int         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    comic_id   int         NOT NULL REFERENCES comic (id) ON DELETE CASCADE,
    in_library boolean     NOT NULL DEFAULT false,
    added_at   timestamptz,
    rating     smallint,
    PRIMARY KEY (user_id, comic_id),
    CONSTRAINT reader_comic_rating_chk CHECK (rating IS NULL OR rating BETWEEN 1 AND 5)
);
CREATE INDEX reader_comic_library_idx ON reader_comic (user_id) WHERE in_library;   -- [5.2]
CREATE INDEX reader_comic_comic_idx   ON reader_comic (comic_id);                   -- average rating, library counts

-- ---------------------------------------------------------------------------
-- 2.11 reader_episode  (purchase access, reading progress, like)
-- ---------------------------------------------------------------------------
CREATE TABLE reader_episode (
    user_id         int         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    episode_id      int         NOT NULL REFERENCES episode (id) ON DELETE CASCADE,
    purchased_at    timestamptz,
    price_paid      smallint,
    scroll_position int         NOT NULL DEFAULT 0,
    is_liked        boolean     NOT NULL DEFAULT false,
    last_viewed_at  timestamptz,
    updated_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, episode_id),
    CONSTRAINT reader_episode_purchase_chk CHECK ((purchased_at IS NULL) = (price_paid IS NULL)),
    CONSTRAINT reader_episode_price_chk    CHECK (price_paid IS NULL OR price_paid BETWEEN 1 AND 100),
    CONSTRAINT reader_episode_scroll_chk   CHECK (scroll_position >= 0)
);
CREATE INDEX reader_episode_episode_idx ON reader_episode (episode_id);

-- ---------------------------------------------------------------------------
-- 2.12 coin_package
-- ---------------------------------------------------------------------------
CREATE TABLE coin_package (
    id        serial        PRIMARY KEY,
    coins     int           NOT NULL,
    price_uah numeric(10,2) NOT NULL,
    is_active boolean       NOT NULL DEFAULT true,
    CONSTRAINT coin_package_coins_chk CHECK (coins > 0),
    CONSTRAINT coin_package_price_chk CHECK (price_uah > 0)
);

-- ---------------------------------------------------------------------------
-- 2.13 fin_transaction
--   coins: balance change (positive for top_up, negative for purchase).
-- ---------------------------------------------------------------------------
CREATE TABLE fin_transaction (
    id                  bigserial     PRIMARY KEY,
    user_id             int           NOT NULL REFERENCES users (id),
    type                varchar(10)   NOT NULL,
    coins               int           NOT NULL,
    amount_uah          numeric(10,2),
    package_id          int           REFERENCES coin_package (id),
    episode_id          int           REFERENCES episode (id),
    status              varchar(10)   NOT NULL,
    provider_payment_id varchar(100),
    created_at          timestamptz   NOT NULL DEFAULT now(),
    CONSTRAINT fin_transaction_type_chk   CHECK (type IN ('top_up', 'purchase')),
    CONSTRAINT fin_transaction_status_chk CHECK (status IN ('pending', 'completed', 'failed')),
    CONSTRAINT fin_transaction_shape_chk  CHECK (
        (type = 'top_up'   AND package_id IS NOT NULL AND episode_id IS NULL AND amount_uah IS NOT NULL)
        OR
        (type = 'purchase' AND episode_id IS NOT NULL AND package_id IS NULL AND amount_uah IS NULL)
    )
);
-- a payment is credited at most once
CREATE UNIQUE INDEX fin_transaction_provider_payment_key
    ON fin_transaction (provider_payment_id) WHERE provider_payment_id IS NOT NULL;
-- protection against double charge: one non-failed purchase per user and episode
CREATE UNIQUE INDEX fin_transaction_one_purchase_key
    ON fin_transaction (user_id, episode_id) WHERE type = 'purchase' AND status <> 'failed';
CREATE INDEX fin_transaction_user_created_idx ON fin_transaction (user_id, created_at DESC);  -- [5.2]
CREATE INDEX fin_transaction_episode_idx      ON fin_transaction (episode_id) WHERE episode_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2.15 notification  (created before the moderation tables, no dependencies on them)
-- ---------------------------------------------------------------------------
CREATE TABLE notification (
    id         serial      PRIMARY KEY,
    user_id    int         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    type       varchar(16) NOT NULL,
    message    text        NOT NULL,
    is_read    boolean     NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    emailed_at timestamptz,
    CONSTRAINT notification_type_chk CHECK (type IN ('moderation', 'new_episode', 'payment'))
);
CREATE INDEX notification_user_read_idx ON notification (user_id, is_read);          -- [5.2]

-- ---------------------------------------------------------------------------
-- 2.16 revision  (edits of published content, applied only after approval)
-- ---------------------------------------------------------------------------
CREATE TABLE revision (
    id         serial       PRIMARY KEY,
    comic_id   int          REFERENCES comic (id) ON DELETE CASCADE,
    episode_id int          REFERENCES episode (id) ON DELETE CASCADE,
    title      varchar(100),
    synopsis   text,
    image_url  varchar(500),
    status     varchar(16)  NOT NULL DEFAULT 'on_moderation',
    created_at timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT revision_status_chk   CHECK (status IN ('on_moderation', 'applied', 'returned', 'rejected')),
    -- exactly one of comic_id / episode_id
    CONSTRAINT revision_target_chk   CHECK ((comic_id IS NULL) <> (episode_id IS NULL)),
    -- synopsis belongs to the comic only
    CONSTRAINT revision_synopsis_chk CHECK (synopsis IS NULL OR (comic_id IS NOT NULL AND char_length(synopsis) <= 2000)),
    CONSTRAINT revision_title_chk    CHECK (title IS NULL OR btrim(title) <> '')
);
-- at most one revision under moderation per item
CREATE UNIQUE INDEX revision_one_pending_comic_key
    ON revision (comic_id)   WHERE status = 'on_moderation' AND comic_id IS NOT NULL;
CREATE UNIQUE INDEX revision_one_pending_episode_key
    ON revision (episode_id) WHERE status = 'on_moderation' AND episode_id IS NOT NULL;
CREATE INDEX revision_comic_idx   ON revision (comic_id)   WHERE comic_id IS NOT NULL;
CREATE INDEX revision_episode_idx ON revision (episode_id) WHERE episode_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2.17 revision_genre
-- ---------------------------------------------------------------------------
CREATE TABLE revision_genre (
    revision_id int NOT NULL REFERENCES revision (id) ON DELETE CASCADE,
    genre_id    int NOT NULL REFERENCES genre (id),
    PRIMARY KEY (revision_id, genre_id)
);

-- ---------------------------------------------------------------------------
-- 2.18 revision_page
-- ---------------------------------------------------------------------------
CREATE TABLE revision_page (
    id          serial       PRIMARY KEY,
    revision_id int          NOT NULL REFERENCES revision (id) ON DELETE CASCADE,
    page_number int          NOT NULL,
    storage_key varchar(500) NOT NULL,
    CONSTRAINT revision_page_number_key UNIQUE (revision_id, page_number),
    CONSTRAINT revision_page_number_chk CHECK (page_number > 0)
);

-- ---------------------------------------------------------------------------
-- 2.14 moderation_audit  (append-only)
--   The foreign keys are intentionally strict (no ON DELETE action): a comic, episode or revision that has an
--   audit record cannot be hard-deleted; the service hides it instead (is_hidden).
-- ---------------------------------------------------------------------------
CREATE TABLE moderation_audit (
    id           serial      PRIMARY KEY,
    moderator_id int         NOT NULL REFERENCES users (id),
    comic_id     int         NOT NULL REFERENCES comic (id),
    episode_id   int         REFERENCES episode (id),
    revision_id  int         REFERENCES revision (id),
    action       varchar(24) NOT NULL,
    comment      text,
    created_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT moderation_audit_action_chk  CHECK (action IN ('approved', 'returned', 'rejected', 'purchases_blocked')),
    CONSTRAINT moderation_audit_comment_chk CHECK (
        action NOT IN ('returned', 'rejected') OR (comment IS NOT NULL AND btrim(comment) <> '')
    )
);
CREATE INDEX moderation_audit_comic_idx   ON moderation_audit (comic_id, created_at);
CREATE INDEX moderation_audit_episode_idx ON moderation_audit (episode_id) WHERE episode_id IS NOT NULL;

CREATE FUNCTION moderation_audit_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'moderation_audit is append-only: % is not allowed', TG_OP;
END;
$$;

CREATE TRIGGER moderation_audit_no_update_delete
    BEFORE UPDATE OR DELETE ON moderation_audit
    FOR EACH ROW EXECUTE FUNCTION moderation_audit_append_only();

CREATE TRIGGER moderation_audit_no_truncate
    BEFORE TRUNCATE ON moderation_audit
    FOR EACH STATEMENT EXECUTE FUNCTION moderation_audit_append_only();

-- ---------------------------------------------------------------------------
-- At most 3 genres per comic / revision
-- ---------------------------------------------------------------------------
CREATE FUNCTION enforce_max_three_genres() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    genre_count int;
BEGIN
    IF TG_TABLE_NAME = 'comic_genre' THEN
        SELECT count(*) INTO genre_count FROM comic_genre WHERE comic_id = NEW.comic_id;
    ELSE
        SELECT count(*) INTO genre_count FROM revision_genre WHERE revision_id = NEW.revision_id;
    END IF;
    IF genre_count >= 3 THEN
        RAISE EXCEPTION 'at most 3 genres are allowed' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER comic_genre_max_three
    BEFORE INSERT ON comic_genre
    FOR EACH ROW EXECUTE FUNCTION enforce_max_three_genres();

CREATE TRIGGER revision_genre_max_three
    BEFORE INSERT ON revision_genre
    FOR EACH ROW EXECUTE FUNCTION enforce_max_three_genres();

-- ---------------------------------------------------------------------------
-- comic.search_vector: title (A) + credited authors (B) + synopsis (C); refreshed when comic or comic_credit change
-- ---------------------------------------------------------------------------
CREATE FUNCTION comic_build_search_vector(p_comic_id int, p_title text, p_synopsis text) RETURNS tsvector
LANGUAGE sql STABLE AS $$
    SELECT setweight(to_tsvector('uk_en', coalesce(p_title, '')), 'A')
        || setweight(to_tsvector('uk_en', coalesce(
               (SELECT string_agg(person_name, ' ') FROM comic_credit WHERE comic_id = p_comic_id), '')), 'B')
        || setweight(to_tsvector('uk_en', coalesce(p_synopsis, '')), 'C');
$$;

CREATE FUNCTION comic_set_search_vector() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.search_vector := comic_build_search_vector(NEW.id, NEW.title, NEW.synopsis);
    RETURN NEW;
END;
$$;

CREATE TRIGGER comic_search_vector_trg
    BEFORE INSERT OR UPDATE OF title, synopsis ON comic
    FOR EACH ROW EXECUTE FUNCTION comic_set_search_vector();

CREATE FUNCTION comic_credit_refresh_search_vector() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        UPDATE comic SET search_vector = comic_build_search_vector(id, title, synopsis) WHERE id = OLD.comic_id;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND (TG_OP = 'INSERT' OR NEW.comic_id <> OLD.comic_id) THEN
        UPDATE comic SET search_vector = comic_build_search_vector(id, title, synopsis) WHERE id = NEW.comic_id;
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER comic_credit_search_vector_trg
    AFTER INSERT OR UPDATE OR DELETE ON comic_credit
    FOR EACH ROW EXECUTE FUNCTION comic_credit_refresh_search_vector();

COMMIT;
