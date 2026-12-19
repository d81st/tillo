# Бланк заключения автоэкспертизы (Word)

Бланк — файл `.docx` с метками в фигурных скобках. Tillo подставляет в них данные дела. Стандартный бланк — заключение на
узбекском из AvtoExpert Pro (реквизиты «INVEST EXPERT PRO»). Свой бланк бизнес загружает сам: **Настройки → Клуб → «Шаблоны
документов»** (там же — «Скачать шаблон», «Пробный документ», «Вернуть стандартный» и список меток).

Примеры файлов лежат в `docs/examples/`:

| Файл | Что это |
|---|---|
| `expertise-conclusion-template.docx` | стандартный бланк с метками — открыть в Word и править |
| `expertise-conclusion-sample.docx` | как выглядит готовое заключение: бланк, собранный по выдуманному делу (Chevrolet Nexia) |

Код: бланк — `apps/hub/src/industries/expertise/templates/conclusion.docx`, данные для меток — `conclusion/conclusion.scope.ts`,
список меток для подсказки и образец — `conclusion/conclusion.kind.ts`. Тест `conclusion.test.ts` следит, что в стандартном бланке нет
ни одной метки, которой нет в данных.

## Метки

**Обычные**: `{report_number}`, `{report_date}`, `{application_date}`, `{report_year}`, `{expert_name}`, `{owner_name}`,
`{car_model}`, `{car_year}`, `{car_color}`, `{body_type}`, `{license_plate}`, `{vin_code}`, `{engine_number}`,
`{transmission_type}`, `{camera_model}`, `{tech_passport}`, `{tech_passport_place}`, `{mileage}`, `{mileage_text}` («36 453 км»
или «-» при неисправном одометре), `{odometer_status}`, `{years_in_use}`, `{production_status}`, `{manufacturer}`,
`{modification_text}`, `{engine_specs}`, `{seats_doors_text}`, `{paint_type}`, `{analog1_mileage}`…`{analog3_price}`,
`{analog1_source_text}`…, `{average_price}`, `{bargain_pct}`, `{market_price}`, `{factory_price}`, `{vehicle_wear_pct}`,
`{hourly_rate}`, `{norms_model}`, `{repair_total}`, `{paint_total}`, `{works_subtotal}`, `{labor_markup_pct}`,
`{labor_markup_sum}`, `{works_total}`, `{works_total_label}`, `{spare_parts_total}`, `{spare_parts_with_wear}`,
`{parts_wear_pct}`, `{parts_wear_note}`, `{materials_total}`, `{grand_total}`, `{grand_total_words}`.

**Износ по MBS-15**: `{avg_annual_mileage}`, `{mileage_by_method}`, `{car_class}`, `{annual_wear_pct}`, `{base_wear_pct}`,
`{mileage_wear_pct}`, `{region_coef}`, `{physical_wear_calc_pct}`, `{physical_wear_pct}`, `{physical_wear_note}`,
`{functional_wear_pct}`, `{years_since_stop}`, `{m1_pct}`…`{m4_pct}`, `{economic_wear_pct}`.

**УТС**: `{tqy_pct}`, `{tqy_car_value}`, `{tqy_amount}`, `{tqy_term}`, `{tqy_reason}`.

Даты печатаются по-узбекски (`2026 йил 11-май`), суммы — с пробелом между тысячами (`319 620`), итог — ещё и прописью, проценты
— с запятой (`27,77`).

**Повторяющиеся строки таблиц.** Открывающая метка — в первой ячейке строки, закрывающая — в последней; строка копируется под
каждую позицию.

| Группа | Поля строки |
|---|---|
| `{#damages}…{/damages}` (акт осмотра) | `idx`, `part`, `damage` |
| `{#removal_works}…{/removal_works}` («Ечиб – ўрнатиш») | `idx`, `part_name`, `hours`, `qty`, `price`, `sum` |
| `{#repair_works}…{/repair_works}` («Таъмирлаш»: ремонт и геометрия) | те же |
| `{#spare_parts}…{/spare_parts}` | `idx`, `name`, `qty`, `price`, `sum` |
| `{#materials}…{/materials}` | `idx`, `name`, `qty` (с единицей), `price`, `sum` |
| `{#tqy_lines}…{/tqy_lines}` | `idx`, `label`, `pct` |
| `{#hourly_sources}…{/hourly_sources}` (абзацы) | `name`, `rate_text` |

Окраска и полировка — по одной строке на всё заключение: `{paint_parts}`, `{paint_hours}`, `{paint_sum}`, `{polish_idx}`,
`{polish_parts}`, `{polish_hours}`, `{polish_sum}`.

**Условия** — абзац или строка печатается, только если значение истинно: `{#имя}…{/имя}` (наоборот — `{^имя}…{/имя}`):
`odometer_faulty`, `has_analog1`…`has_analog3`, `has_market`, `has_wear`, `wear_by_price`, `wear_combined`, `has_markup`,
`has_paint`, `has_polish`, `has_tqy`, `tqy_not_applicable`, `has_manufacturer`, `has_modification`, `has_engine_specs`,
`has_paint_type`, `has_seats_doors`.

**Фото**: `{%photo_1}`…`{%photo_6}` вставляют картинку (первые шесть JPEG/PNG дела по порядку), `{caption_1}`…`{caption_6}` —
подписи. Рамка под фото — 8,2 × 6,2 см; картинка вписывается без растягивания.

## Как править бланк

1. Правьте текст в Word, не трогая фигурные скобки. Метку пишите целиком, без смены шрифта внутри скобок (Word иначе режет её
   на части).
2. Загрузите файл в настройках. Tillo проверит, что это настоящий `.docx` без макросов, что метки закрыты и что нет меток,
   которых документ не знает (опечатка `{nomer}` вместо `{number}` покажется сразу, а не в документе клиента).
3. Нажмите «Пробный документ» — увидите бланк, заполненный выдуманным делом.
4. Новая метка (нужно новое поле в документе) — это правка кода: ключ в `buildScope` (`conclusion.scope.ts`), строка в списке
   `FIELDS` и значение в образце (`conclusion.kind.ts`).

## Чего в AvtoExpert было, а здесь сделано иначе

- Бланк хранится в базе бизнеса (до 2 МБ), а не в Supabase Storage: работает без ключей хранилища. Версии бланка
  (`TEMPLATE_VERSION`) не нужны: новый бланк сбрасывает готовые документы сам.
- Архивная копия старого бланка (`templates/archive/expertise.docx`) и скрипты разметки образца (`scripts/markup-template.cjs`,
  `template-*.cjs`) не переносились: бланк уже размечен, а новый образец от заказчика размечается в Word вручную по списку выше.
