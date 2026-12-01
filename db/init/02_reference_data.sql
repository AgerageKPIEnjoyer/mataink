-- Reference data (docs/data-model.md, section 6). Runs once, after 01_schema.sql.

BEGIN;

INSERT INTO genre (name) VALUES
    ('Бойовик'),
    ('Супергерої'),
    ('Фентезі'),
    ('Пригоди'),
    ('Нуар'),
    ('Містика'),
    ('Наукова фантастика'),
    ('Романтика');

-- Package prices are defined on the server only (values from screen 4.8).
INSERT INTO coin_package (coins, price_uah) VALUES
    (100, 50.00),
    (500, 200.00),
    (1000, 350.00);

COMMIT;
