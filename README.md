<img src="public/assets/icon.svg" width="64" height="64" alt="">

# Vaigame

Магазин доната в игры для РУ-сегмента: Steam, Roblox, PUBG Mobile, Genshin Impact, Honkai: Star Rail, подписки на нейросети и т.д.

- **Демо:** https://gptsubs.github.io/imbovo/ (без сервера: аккаунты и заказы хранятся в браузере, оплата тестовая)
- **Стек:** Node.js 22.13+ без зависимостей (`node:http`, `node:sqlite`), фронтенд на чистом HTML/CSS/JS.

## Демо под другими брендами

Из того же кода собираются три демо со своим именем, логотипом и стилем:

- [LootLavka](https://gptsubs.github.io/imbovo/lootlavka/): редакционный стиль, тёплая бумага и томатный акцент (референс deck.gallery).
- [PressLoot](https://gptsubs.github.io/imbovo/pressloot/): чёрный с кислотным лаймом, сетка и неон (референс godly.design).
- [PressForLoot](https://gptsubs.github.io/imbovo/pressforloot/): монохромный UI-кит, клавиши и синий акцент (референс 21st.dev).

Бренды лежат в `brands/<slug>/` (`brand.json`, `icon.svg`, `theme.css`). `npm run build:demos` собирает их в `dist/<slug>/`, эти папки выкладываются в ветку `gh-pages`.

## Что умеет

- Каталог игр и подписок (`public/catalog.json`), поиск, категории, страница каждой игры с пакетами.
- Регистрация и вход по email (пароли в scrypt, сессия в HttpOnly-cookie), согласие на обработку данных.
- Быстрый вход в один клик: Telegram, Google, Steam, Discord. Аккаунты склеиваются по подтверждённому email.
- Админка `admin.html`: выручка, заказы со сменой статуса, пользователи и способ входа.
  «Товары и цены» — цены, видимость, свои названия и описания лотов, карточка игры (название, подпись, иконка, описание), ручные игры и товары.
  «Поставщики» — автозакуп у Bulk Epin (привязка товаров — `suppliers.json`), себестоимость и наценка.
- Заказы и «Мои покупки» со статусами: ждёт оплаты → выдаётся → выполнен.
- Оплата через ЮKassa (`PAYMENT_MODE=yookassa`) или тестовая кнопка (`PAYMENT_MODE=test`).
- Светлая и тёмная тема (по системе + переключатель), баннер согласия на cookie, страница документов.

## Запуск локально

```bash
cp .env.example .env
npm start            # http://localhost:3000
```

## Выкладка на свой домен

1. Арендуйте VPS с сервером в России (Timeweb Cloud, Selectel, REG.RU): этого требует 152-ФЗ. Поставьте Node.js 22.
2. Склонируйте репозиторий, создайте `.env` по образцу `.env.example`, укажите `PUBLIC_URL=https://ваш-домен`.
3. Запустите как сервис, например `pm2 start npm --name vaigame -- start`.
4. Поставьте перед ним Caddy, он сам выпустит HTTPS-сертификат:
   ```
   vaigame.com {
     reverse_proxy localhost:3000
   }
   ```
5. Направьте A-запись домена на IP сервера.

База лежит в `data/vaigame.db` (SQLite), делайте её резервную копию. Схема обновляется сама при запуске (миграции через `PRAGMA user_version`).

## Быстрый вход и админка

Кнопки входа появляются, только когда заданы ключи в `.env` (см. `.env.example`):

| Способ | Где взять | Что указать у провайдера |
|---|---|---|
| Google | console.cloud.google.com → Credentials → OAuth client (Web) | Redirect URI `https://домен/api/auth/google/callback` |
| Discord | discord.com/developers/applications → OAuth2 | Redirect `https://домен/api/auth/discord/callback` |
| Telegram | @BotFather → новый бот, токен в `TELEGRAM_BOT_TOKEN` | `/setdomain` → ваш домен |
| Steam | ключи не нужны (`STEAM_API_KEY` — по желанию, для ника) | — |

Администратор — пользователь из `ADMIN_EMAILS` или назначенный командой:

```bash
node server.js make-admin you@mail.ru   # или id пользователя
```

Админка открывается по адресу `https://домен/admin.html` (в меню сайта появляется ссылка «Админка»).

## Перед тем как принимать деньги

- [ ] Оформить ИП или ООО.
- [ ] Подключить ЮKassa: `YOOKASSA_SHOP_ID`, `YOOKASSA_SECRET_KEY`, `PAYMENT_MODE=yookassa`. В кабинете ЮKassa включить уведомления на `https://ваш-домен/api/payments/yookassa` (события `payment.succeeded` и `payment.canceled`).
- [ ] Подключить поставщика доната: в функцию `fulfil()` в `server.js` добавляется вызов его API. Сейчас выдача имитируется.
- [ ] Заполнить реквизиты в `public/legal.html` (выделены лаймовым), подать уведомление в Роскомнадзор как оператор персональных данных.
- [ ] Проверить цены в `public/catalog.json`.
- [ ] Логотипы игр — товарные знаки правообладателей; при необходимости заменить своими артами.
