# AI Host for Cafes & Restaurants — production

AI-хост для кафе, ресторанов и баров Virginia Beach Oceanfront: чат с гостями на 12 языках, бронь столиков, SMS-очередь (waitlist), прямые заказы навынос без комиссий приложений доставки, симуляции пропущенного звонка и ночного голосового звонка, админ-дашборд владельца с KPI и калькулятором окупаемости.

Стек как у HaulLane: Node.js, одна зависимость `pg`, PostgreSQL в Supabase, деплой на Render. Без `DATABASE_URL` работает в in-memory демо-режиме.

## Что внутри

- **Гостевой чат** (EN, RU, ES, DE, FR, PT, IT, PL, UK, ZH, JA, KO): часы, меню, парковка, безглютен/веган, дети и собаки, живая музыка, банкеты, подарочные карты. Быстрые кнопки + свободный текст, автоопределение языка браузера.
- **Бронь столика**: дата/время/гости/имя/телефон, группы и банкеты, подтверждение.
- **Waitlist**: гость встаёт в очередь, видит позицию и ETA, «SMS, когда столик готов» (симуляция).
- **Pickup-заказы**: меню с ценами, корзина, итог, оценка сэкономленной комиссии доставки (по умолчанию 25%).
- **Пропущенный звонок → SMS** и **ночной голосовой звонок**: пошаговые симуляции с озвучкой в браузере; лиды пишутся в базу.
- **Админка** (`admin` + пароль из `ADMIN_PASSWORD`): KPI (чаты, ночные обращения, брони, очередь, заказы $, сэкономленная комиссия, лиды), списки со сменой статусов, настройки заведения и меню, редактор базы знаний (JSON ответов на 12 языках), ROI-калькулятор.
- **Виджет** для сайта ресторана: `<script src="https://ВАШ-ДОМЕН/widget.js"></script>` — кнопка «Chat with us» открывает гостевой чат.

## Цены для клиента (пилот)

- Пилот: **$490 setup + $199/мес**; для группы заведений $349–499/мес.
- Аргумент: рестораны пропускают ~треть звонков в пик, комиссии доставки 15–30%; прямой pickup и восстановленные брони окупают подписку.

## Деплой (Render + Supabase, как HaulLane)

1. Supabase: **отдельный проект не нужен.** На бесплатном тарифе Supabase только 2 активных проекта (уже заняты HaulLane и ai-frontdesk), поэтому AI Host делит проект **ai-frontdesk** с другими приложениями: тот же `DATABASE_URL`, но своя схема PostgreSQL. В Environment задайте `DB_SCHEMA=cafe` — при первом запуске сервер сам создаст схему `cafe` и все таблицы внутри неё, данные отеля/магазина не пересекаются. (Если позже появится отдельный проект — просто уберите `DB_SCHEMA`, таблицы создадутся в `public`, как раньше.)
2. В Supabase: **Connect → Session pooler**, скопировать строку, заменить `[YOUR-DATABASE-PASSWORD]` на пароль базы.
3. GitHub: залить файлы в приватный репозиторий.
4. Render: **New → Web Service** (регион Virginia) или Blueprint по `render.yaml`: Build `npm install --omit=dev`, Start `node server.js`, Health Check `/api/health`.
5. Environment: `DATABASE_URL` (строка из шага 2), `ADMIN_PASSWORD` (придумать и сохранить), `DB_SCHEMA=cafe` (общий проект Supabase с ai-frontdesk), `NODE_VERSION=24`, `COOKIE_SECURE=1`.
6. Deploy. Таблицы создадутся сами при первом запуске, демо-меню и база знаний засеются. Проверка: `https://ВАШ-СЕРВИС.onrender.com/api/health` → `{"ok":true,"db":"postgresql"}`.
7. Бесплатный Render засыпает после ~15 минут простоя; для платящего клиента — Starter $7/мес.

## Локальный запуск

```bash
npm install
node server.js          # демо без базы: http://localhost:8080
DATABASE_URL=postgresql://... ADMIN_PASSWORD=secret node server.js   # с базой
```

Вход в админку: логин `admin`, пароль из `ADMIN_PASSWORD` (если не задан — `admin123`, сменить до боевого запуска; пароль применяется при первом создании пользователя).

## Следующие этапы (платно)

- Настоящие SMS и голос: Twilio / Vapi (номер заведения, text-back на пропущенный звонок, голосовой агент).
- Подключение LLM для свободных ответов поверх базы знаний.
- Интеграции: OpenTable/SpotHopper, POS (Toast/Square), Google Business Profile messaging.
- Оплата pickup-заказов картой (Stripe), подарочные карты онлайн.
- Напоминания о брони и просьбы об отзыве после визита.

## API

- `GET /api/health`, `GET /api/config`
- `POST /api/chat` `{lang, message, intent?, conversationId?}`
- `POST /api/reservations`, `POST /api/waitlist`, `POST /api/orders`, `POST /api/leads`
- `POST /api/login` / `POST /api/logout`
- Admin: `GET /api/admin/summary`, `PATCH /api/admin/{reservations|waitlist|orders|leads}/:id`, `PUT /api/admin/settings`, `GET|PUT /api/admin/knowledge`
