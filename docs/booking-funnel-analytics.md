# Аналитика воронки бронирования

Как устроено отслеживание шагов бронирования Zayro Studio, какие события
и параметры уходят в GTM / GA4 / Meta, как это настроить и проверить, и как
таргетологу построить отчёт по воронке.

Код: `src/lib/analytics/browser/booking.ts` (`trackBookingEvent()`), конверсии —
`src/lib/analytics/browser/tracker.ts` (`trackConversion()`), сервер —
`src/lib/analytics/server/hooks.ts`. Общая настройка аналитики —
[ANALYTICS_SETUP.md](../ANALYTICS_SETUP.md), матрица платформ —
[marketing-event-matrix.md](marketing-event-matrix.md).

## 1. Как это работает

- Компоненты бронирования вызывают **одну функцию** — `trackBookingEvent(имя, параметры)`.
  Она сама решает, куда отправить событие:
  - **dataLayer** (если подключён GTM) или **gtag** (GA4 без GTM) — только с согласием на *аналитику*;
  - **Meta Pixel** — пользовательские события для 4 ключевых шагов, только с согласием на *рекламу*;
  - **собственная аналитика сайта** (админка → Аналитика) — как раньше.
- Остальные рекламные платформы (TikTok, Reddit, X, Pinterest, LinkedIn и т. д.)
  настраиваются в GTM на те же события dataLayer — либо получают стандартные
  конверсии `InitiateCheckout` / `Purchase` от сайта и сервера (см. матрицу).
- **Оплата подтверждается только сервером.** `begin_checkout` уходит после того,
  как сервер создал сессию Stripe Checkout; `purchase`, `payment_success` и
  `booking_completed` — после того, как webhook Stripe (с проверкой подписи)
  подтвердил оплату и бронь в базе. Простое открытие страницы `/booking/success`
  ничего не засчитывает: страница спрашивает статус у сервера.
- **Серверная копия покупки**: тот же `purchase` уходит с сервера в GA4
  (Measurement Protocol), Meta Conversions API, Reddit, TikTok, X, Pinterest —
  с тем же `event_id`, поэтому платформы склеивают браузерную и серверную копии.
- **Без дублей**: каждая конверсия запоминается в браузере (localStorage, 100
  последних `event_id`), поэтому обновление страницы, кнопка «Назад», вторая
  вкладка или повторное открытие ссылки из письма не отправляют покупку снова.
- **Без персональных данных**: имя, email, телефон, заметки, гости, ID удержания
  слота, ID Stripe, настоящий ID брони и ссылки Manage Booking никогда не уходят
  ни в dataLayer, ни в рекламные системы. Параметры проходят через белый список,
  строки, похожие на email или телефон, отбрасываются. `booking_id` — это
  необратимый хеш настоящего ID брони: по нему нельзя найти или изменить бронь.

## 2. Фактическая воронка Zayro и соответствие ТЗ

| Экран на сайте | `step_name` | `step_number` | В ТЗ |
| --- | --- | --- | --- |
| Выбор услуги (Solo Session, Podcast Pro, Full Production, фото, тур…) | `service` | 1 | — (в ТЗ услуги выбираются позже; у нас — первым шагом) |
| Выбор сетапа («комнаты»): Sofa Lounge, Conversation Corner… — **только если у услуги больше одного сетапа** | `room` | 2 | Pick Your Room (1) |
| Длительность и дата, затем время (два экрана одного шага) | `date_time` | 3 | Date & time (2) |
| Доп. услуги (add-ons, в т. ч. дополнительная камера) — **только если у услуги они есть** | `addons` | 4 | Services & add-ons (3) **и** Extra options (4) — у нас это один экран |
| Контактные данные и анкета | `customer_details` | 5 | Customer details (5) |
| Проверка заказа, согласие с правилами и кнопка оплаты → Stripe Checkout | `payment` | 6 | Payment (6) |

Отдельного экрана «Extra options» (например, Extra Camera Angle) на сайте нет: такие
опции продаются как add-ons на экране `addons`. Поэтому события
`booking_extra_selected` / `booking_extra_removed` не отправляются — их роль
выполняют `booking_addon_selected` / `booking_addon_removed` (в параметре
`addon_name` видно, какая опция). Если отдельный экран появится, достаточно
добавить шаг в `BOOKING_STEPS`.

Студийный тур (бесплатный) проходит те же экраны без оплаты: у его событий
`booking_type = tour`. Бронирование по месячному пакету (уже оплаченные сессии
клиента) в рекламную воронку не входит.

## 3. Все события

Общие параметры **каждого** события воронки:

| Параметр | Значение |
| --- | --- |
| `event_id` | уникальный ID события (для конверсий — общий с серверной копией) |
| `studio_name` | `Zayro Studio` |
| `page_path` | путь страницы без параметров (`/booking`) |
| `source`, `medium`, `campaign`, `content`, `term` | UTM последнего непрямого захода (см. §5) — при согласии на аналитику |
| `landing_page` | страница входа с этой рекламы |
| `gclid`, `gbraid`, `wbraid`, `fbclid`, `ttclid`, `rdt_cid`, `epik`, `twclid` | click ID рекламных систем — **только при согласии на рекламу** |
| `booking_type` | `session` или `tour` |
| `service_id`, `service_name`, `service_category` | услуга (после её выбора) |

| Событие | Когда отправляется | Дополнительные параметры |
| --- | --- | --- |
| `booking_started` | клик по любой кнопке/ссылке на `/booking` («Book Your Session», «Book now», карточки цен) **или** открытие `/booking` напрямую; один раз на попытку бронирования | `entry` (`cta` / `booking_page` / `deep_link`), `button_location`, `service_id` (если кнопка вела на конкретную услугу) |
| `booking_step_viewed` | экран шага действительно открыт (не при перерисовке; повторное открытие после «Назад» — новое событие) | `step_name`, `step_number`, `room_id`, `room_name`; на шаге `payment` — `value`, `booking_total`, `currency` |
| `booking_service_selected` | услуга выбрана | — |
| `booking_room_selected` | выбран сетап (в т. ч. по ссылке с главной) | `room_id`, `room_name`, `entry=deep_link` для ссылки |
| `booking_duration_selected` | изменена длительность сессии | `duration` (мин), `hours` |
| `booking_date_selected` | выбрана дата | `selected_date`, `days_ahead`, `duration`, `hours`, `room_*` |
| `booking_time_selected` | выбрано время | `selected_date`, `selected_time`, `duration`, `hours`, `room_*` |
| `booking_addon_selected` | доп. услуга добавлена или увеличено количество | `addon_id`, `addon_name`, `quantity` |
| `booking_addon_removed` | доп. услуга убрана или уменьшено количество | `addon_id`, `addon_name`, `quantity` (сколько осталось) |
| `booking_addons_completed` | нажата «Continue» на экране доп. услуг | `addons_count` |
| `customer_details_completed` | контакты заполнены верно **и** сервер зарезервировал время | `selected_date`, `selected_time`, `duration`, `addons_count`, `value`, `booking_total`, `currency` |
| `begin_checkout` | **сервер** создал сессию Stripe Checkout (не клик) | `value`, `currency`, `booking_id`, `items`, `service_*`, `duration`, `selected_date`, `selected_time` |
| `payment_success` | **сервер** подтвердил оплату | `transaction_id`, `value`, `currency`, `booking_id`, … |
| `purchase` | **сервер** подтвердил оплату (стандартное событие GA4) | `transaction_id`, `value`, `booking_total`, `tax`, `currency`, `items`, `booking_id`, … |
| `booking_completed` | бронь подтверждена (платная или бесплатная/тур) | `transaction_id` (для платной), `value` (0 для бесплатной), `booking_type`, `booking_id` |
| `payment_failed` | сервер не смог создать оплату (`reason=checkout_unavailable`) или Stripe сообщает, что сессия не оплачена (`reason=not_paid`); один раз на оплату | `reason` |
| `payment_cancelled` | клиент вернулся из Stripe Checkout без оплаты (страница `/booking/cancel`); один раз на попытку | `reason=left_checkout` |
| `booking_step_back` | клиент нажал «Назад» / «Change» | `from_step`, `to_step`, `step_name` и `step_number` (куда вернулся) |

`value` / `booking_total` до резервирования не отправляются: точную сумму (с
налогом и доп. услугами) считает сервер в момент резервирования.

Если в GA4 настроен серверный приём покупок (`GA4_API_SECRET`), в dataLayer вместо
`purchase` / `begin_checkout` приходит `zayro_conversion` с `conversion_name`, чтобы
GA4 не получил покупку дважды (см. ANALYTICS_SETUP.md §4). `payment_success` и
`booking_completed` приходят в любом случае.

**Meta Pixel** получает (с согласием на рекламу): пользовательские события
`BookingStarted`, `BookingRoomSelected`, `BookingTimeSelected`,
`BookingDetailsCompleted` (для аудиторий и воронки в Events Manager) и, как
раньше, стандартные `PageView`, `ViewContent`, `InitiateCheckout`, `Purchase`
(последние два — с серверной копией через Conversions API).

## 4. Этап → событие → где отправляется

| Этап воронки | Событие | Где отправляется |
| --- | --- | --- |
| Клик «Book Your Session» / любая ссылка на `/booking` | `booking_started` | `src/components/analytics/AnalyticsProvider.tsx` (обработчик кликов) |
| Открытие `/booking` без клика | `booking_started` | `BookingFlow.tsx`, эффект после загрузки |
| Открытие любого шага | `booking_step_viewed` | `BookingFlow.tsx` → `createStepViewTracker()` |
| Выбор услуги | `booking_service_selected` | `BookingFlow.tsx` → `selectService` |
| Выбор комнаты (сетапа) | `booking_room_selected` | `BookingFlow.tsx` → карточка сетапа; ссылка с главной — эффект `preferredSetup` |
| Длительность | `booking_duration_selected` | `BookingFlow.tsx` → кнопки «1 h / 2 h…» |
| Дата | `booking_date_selected` | `BookingFlow.tsx` → `selectDate` |
| Время | `booking_time_selected` | `BookingFlow.tsx` → `selectSlot` |
| Доп. услуги | `booking_addon_selected` / `booking_addon_removed` | `BookingFlow.tsx` → `setAddonQuantity` |
| Доп. услуги завершены | `booking_addons_completed` | `BookingFlow.tsx` → кнопка «Continue» |
| Контакты заполнены | `customer_details_completed` | `BookingFlow.tsx` → `reserveSlot` после ответа сервера |
| Переход к оплате | `booking_step_viewed` (`payment`) + `begin_checkout` | `BookingFlow.tsx` (экран проверки) + `confirmOrPay` → `trackConversion` с данными сервера (`/api/payment/create-checkout-session`) |
| Оплата подтверждена | `purchase`, `payment_success`, `booking_completed` | браузер: `/booking/success` → `trackConversion` после `/api/booking/verify-session`; сервер: webhook Stripe → `analyticsPurchaseConfirmed` (GA4 MP, Meta CAPI, …) |
| Ошибка оплаты | `payment_failed` | `BookingFlow.tsx` (`confirmOrPay`), `/booking/success` (сессия не оплачена) |
| Отмена оплаты | `payment_cancelled` | `/booking/cancel/page.tsx` |
| Назад | `booking_step_back` | `BookingFlow.tsx` → `goBack` (кнопки «Back», «Change», возврат с экрана проверки) |

События выбора отправляются **после** того, как React применил новое состояние
(очередь `afterCommit` в `BookingFlow.tsx`); `customer_details_completed` — только
после успешного ответа сервера.

## 5. UTM и click ID

- На каждой странице сайт считывает UTM, click ID и внешний источник перехода.
- При согласии на **аналитику** это сохраняется в браузере (`localStorage`,
  `zayro_attribution_v1`, 90 дней) и добавляется ко всем событиям воронки, даже
  если клиент бронирует через несколько дней или после перехода по страницам.
- Модель — **последний непрямой заход**: новый переход с рекламы (UTM, click ID,
  внешний сайт) заменяет сохранённый; прямой заход (набрал адрес, переход
  внутри сайта) — нет.
- Click ID сохраняются и отправляются **только при согласии на рекламу**; при отзыве
  согласия на аналитику запись удаляется.
- Сервер, как и раньше, хранит атрибуцию сеанса и брони (снимок на момент
  Checkout) — по ней строятся отчёты админки и серверные конверсии.

## 6. Переменные окружения

Все значения — в Vercel → Settings → Environment Variables. В коде ID нет.

| Переменная | Назначение |
| --- | --- |
| `ANALYTICS_VENDORS_ENABLED` | общий выключатель всех внешних систем (`1` — вкл.) |
| `ANALYTICS_DISABLED_PROVIDERS` | выключить отдельных провайдеров, не удаляя их ID: через запятую `gtm`, `ga4`, `google_ads`, `meta`, `meta_funnel` (только пользовательские события воронки в Meta), `reddit`, `pinterest`, `tiktok`, `x`. Действует и на браузер, и на серверные API |
| `ANALYTICS_DEBUG` | `1` — режим отладки на preview-деплое (в `next dev` включён всегда; на production не ставить) |
| `NEXT_PUBLIC_GTM_CONTAINER_ID` | ID контейнера GTM (`GTM-XXXXXXX`) |
| `NEXT_PUBLIC_GA4_MEASUREMENT_ID` | ID потока GA4 (`G-XXXXXXX`) |
| `GA4_API_SECRET` | секрет Measurement Protocol (серверный `purchase`) |
| `GOOGLE_ADS_CONVERSION_ID`, `GOOGLE_ADS_BOOKING_CONVERSION_LABEL` (+ `_TOUR_`, `_CONTACT_`) | Google Ads |
| `NEXT_PUBLIC_META_PIXEL_ID`, `META_CONVERSIONS_API_TOKEN`, `META_TEST_EVENT_CODE` | Meta Pixel и Conversions API |
| `ANALYTICS_ENCRYPTION_SECRET` | шифрование click ID на сервере |
| TikTok / Reddit / X / Pinterest | см. ANALYTICS_SETUP.md §3 |

Пока `ANALYTICS_VENDORS_ENABLED` не включён или ID не заданы, сайт и бронирование
работают как обычно: события только пишутся в собственную аналитику (и в консоль
в режиме отладки).

## 7. Настройка GTM

1. **Переменные** (Variables → User-Defined → Data Layer Variable, версия 2):
   `step_name`, `step_number`, `service_id`, `service_name`, `service_category`,
   `room_id`, `room_name`, `selected_date`, `selected_time`, `duration`,
   `addon_id`, `addon_name`, `quantity`, `value`, `currency`, `booking_total`,
   `booking_id`, `transaction_id`, `event_id`, `booking_type`, `reason`,
   `source`, `medium`, `campaign`, `content`, `term`, `from_step`, `to_step`.
   Назовите их `DLV - <имя>`.
2. **Триггер** «Booking funnel»: Custom Event, имя события — регулярное выражение
   `^(booking_.*|customer_details_completed|payment_success|payment_failed|payment_cancelled)$`.
3. **Тег GA4 Event**: Event Name = `{{Event}}`, параметры — переменные из п. 1
   (только нужные), триггер «Booking funnel». Проверки согласия: `analytics_storage`.
4. `begin_checkout` и `purchase`: если `GA4_API_SECRET` **не** задан — отдельный
   тег GA4 Event на каждое (с `items`, `transaction_id`, `value`, `currency`).
   Если задан — эти события GA4 получает с сервера, тегов **не** создавать.
5. **Google Ads**: тег Conversion Tracking на `purchase` (или на
   `zayro_conversion` с условием `conversion_name = purchase_confirmed`), Transaction
   ID = `{{DLV - transaction_id}}`, Value = `{{DLV - value}}`, Currency =
   `{{DLV - currency}}`. Плюс тег Conversion Linker.
6. **Meta, TikTok, Reddit, X, Pinterest**: базовые пиксели в GTM **не добавлять**
   — сайт загружает их сам (с согласием), второй экземпляр удвоит события. Для
   платформ, которых нет на сайте (например, LinkedIn), можно создать теги в GTM
   на те же события dataLayer с проверкой согласия `ad_storage`.
7. Включите встроенные проверки согласия для всех тегов (Consent Overview).
8. Preview → проверка (§9) → Publish.

## 8. Настройка GA4

1. Admin → Data display → Events → отметьте как **Key events**: `purchase`
   (основное), при желании `begin_checkout` и `customer_details_completed`.
2. Admin → Custom definitions → Create custom dimension (Event scope) для:
   `step_name`, `service_name`, `service_category`, `room_name`, `addon_name`,
   `booking_type`, `reason`, `selected_time`, `from_step`, `to_step`.
   Custom metrics: `step_number`, `duration`, `quantity`, `booking_total`.
3. Admin → Data collection → включите Google Signals только если это допускает
   политика конфиденциальности; для воронки он не нужен.
4. Свяжите GA4 с Google Ads (Admin → Product links).

## 9. Проверка

**Режим отладки сайта.** В `next dev` (или на preview с `ANALYTICS_DEBUG=1`)
каждое событие пишется в консоль браузера:
`[analytics] booking_time_selected {…payload…} {dataLayer: true, meta: false}`.
Там видно и то, что не ушло из-за отсутствия согласия. На production консоль
молчит.

**GTM Preview (Tag Assistant).** Preview → откройте сайт → примите cookies →
пройдите бронирование. В левой колонке должны появиться `booking_started`,
`booking_step_viewed` (по одному на открытие шага), `booking_*_selected`,
`customer_details_completed`, `begin_checkout`. Откройте событие → вкладка Data
Layer: проверьте параметры и что в них нет имени, email и телефона. На вкладке
Tags — что сработал тег GA4.

**GA4 DebugView.** Admin → DebugView. Устройство появится при включённом
Preview в GTM (или с расширением Google Analytics Debugger). Пройдите воронку,
проверьте события и параметры. Тестовую оплату делайте только на preview со
Stripe test mode (`4242 4242 4242 4242`), не на production.

**Meta Pixel Helper.** Расширение Chrome «Meta Pixel Helper» на сайте с согласием
на рекламу: видны `PageView`, `BookingStarted`, `BookingRoomSelected`,
`BookingTimeSelected`, `BookingDetailsCompleted`, `InitiateCheckout`, на странице
успеха — `Purchase`. В Events Manager → Test events (с `META_TEST_EVENT_CODE` на
preview) `Purchase` от браузера и сервера должен показываться как
дедуплицированный (одинаковый `event_id`).

**Повторы.** Обновите страницу успеха, откройте её ссылку во второй вкладке —
новых `purchase` / `booking_completed` быть не должно.

## 10. Отчёт по воронке для таргетолога (GA4 → Explore)

1. GA4 → **Explore** → **Funnel exploration** (Воронка).
2. **Steps** (шаги) — по одному условию «Event name =»:
   1. `booking_started`
   2. `booking_room_selected` *(для услуг без выбора сетапа шаг пропускается —
      для общей воронки лучше брать `booking_service_selected`)*
   3. `booking_time_selected` (дата и время выбраны)
   4. `booking_step_viewed` с параметром `step_name = customer_details` (доп. услуги
      пройдены) — или `booking_addons_completed`, если смотрите только услуги с доп.
      опциями
   5. `customer_details_completed`
   6. `begin_checkout`
   7. `payment_success` (или `purchase`)
3. Включите **Make open funnel** = выкл. (пользователь должен пройти с первого
   шага), **Show elapsed time** — чтобы видеть время между шагами.
4. Отчёт сразу показывает число пользователей на шаге, конверсию между
   соседними шагами (completion rate), процент ухода (abandonment rate) и общую
   конверсию от первого шага до оплаты.
5. **Breakdown** (разбивка) — перетащите измерение:
   - `Session source / medium` и `Session campaign` (стандартные) или свои
     `source` / `campaign` из параметров событий — конверсия по кампаниям;
   - `room_name`, `service_name`, `addon_name` — различия между комнатами,
     услугами и доп. опциями;
   - `Device category` — мобильные против десктопа.
6. **Где уходят**: в шаге нажмите на столбец → «View users who abandoned» →
   можно создать аудиторию для ретаргетинга (через связь GA4 ↔ Google Ads).
7. **Покупки и выручка по кампаниям**: Reports → Monetization → Ecommerce
   purchases или Explore → Free form: строки `Session campaign`, метрики
   `Purchases`, `Purchase revenue`, `Key events`. Возвраты учитываются GA4 по
   событию `refund` с сервера.
8. **Возвраты назад**: Free form, событие `booking_step_back`, разбивка по
   `from_step` → `to_step` — на каком шаге клиенты сомневаются.

То же самое без GA4 видно в админке сайта: **Аналитика → воронка бронирования**
и **Маркетинговый центр** (по платформам и кампаниям, с расходами).
