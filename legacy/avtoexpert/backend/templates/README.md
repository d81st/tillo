# Шаблоны документов

`original_example.docx` — единственный шаблон, который читает генератор
(`src/modules/reports/reports.document.ts`). Это реальное заключение на узбекском
языке, в котором данные примера заменены плейсхолдерами `docxtemplater`.

`archive/expertise.docx` — архивная копия старого шаблона, кодом не используется.

## Плейсхолдеры

Ключи совпадают с объектом, который строит `buildRenderData` в `reports.document.ts`.

**Скаляры:** `{expert_name}`, `{report_number}`, `{report_date}`, `{application_date}`,
`{report_year}`, `{car_model}`, `{car_year}`, `{car_color}`, `{body_type}`,
`{license_plate}`, `{owner_name}`, `{tech_passport}`, `{tech_passport_place}`,
`{mileage_text}` (`36 453 км` или `-` при неисправном одометре), `{years_in_use}`,
`{vin_code}`, `{engine_number}`, `{transmission_type}`, `{camera_model}`,
`{production_status}`, `{analog1_mileage}`…`{analog3_price}`, `{average_price}`,
`{bargain_pct}`, `{market_price}`, `{factory_price}`, `{vehicle_wear_pct}`,
`{hourly_rate}`, `{repair_total}`, `{paint_total}`, `{works_subtotal}`,
`{labor_markup_pct}`, `{labor_markup_sum}`, `{works_total}`, `{works_total_label}`,
`{spare_parts_total}`, `{parts_wear_pct}`, `{parts_wear_note}`, `{spare_parts_with_wear}`,
`{materials_total}`, `{grand_total}`, `{grand_total_words}`.

**Износ по MBS-15** (см. `src/modules/reports/reports.valuation.ts`): `{avg_annual_mileage}`,
`{mileage_by_method}`, `{car_class}`, `{annual_wear_pct}`, `{base_wear_pct}`,
`{mileage_wear_pct}`, `{region_coef}`, `{physical_wear_calc_pct}`, `{physical_wear_pct}`,
`{physical_wear_note}`, `{functional_wear_pct}`, `{years_since_stop}`, `{m1_pct}`…`{m4_pct}`,
`{economic_wear_pct}`.

У аналогов `{analog1_source_text}`…`{analog3_source_text}` — «; манба: …» или пусто.
Статус производства и коробка передач печатаются по-узбекски.

В синтезе `{tqy_term}` — « + сумма УТС» или пусто. `{norms_model}` — чьи нормы времени
применены (в списке литературы). Проценты и дроби печатаются с запятой (`27,77`, `0,6 кг`).

Даты выводятся как `2026 йил 11-май`, суммы — с разделителем тысяч (`319 620`),
итоговая сумма дублируется прописью на узбекском.

**Повторяющиеся строки таблиц** (открывающий тег в первой ячейке строки,
закрывающий — в последней; docxtemplater клонирует строку под каждую позицию,
объединённые ячейки итоговых строк не затрагиваются):

| Группа | Поля строки |
|---|---|
| `{#damages}…{/damages}` (акт осмотра, после «…қисмлари шкастланганлиги аниқланди:») | `idx`, `part` (часть), `damage` (вид повреждения с уточнением в скобках) |
| `{#removal_works}…{/removal_works}` (1-жадвал «Ечиб – ўрнатиш») | `idx`, `part_name`, `hours` (н/с), `qty`, `price` (н/с × нормо-час), `sum` |
| `{#repair_works}…{/repair_works}` («Таъмирлаш ишлари»: ремонт и геометрия кузова) | `idx`, `part_name`, `hours`, `qty`, `price`, `sum` |
| `{#spare_parts}…{/spare_parts}` | `idx`, `name`, `qty`, `price`, `sum` |
| `{#materials}…{/materials}` | `idx`, `name`, `qty`, `price`, `sum` |

Окраска и полировка («Буёқлаш ишлари») — по одной строке на всё заключение:
`{paint_parts}` (перечень элементов), `{paint_hours}` (сумма нормо-часов), `{paint_sum}`;
`{polish_idx}`, `{polish_parts}`, `{polish_hours}`, `{polish_sum}`. Нормо-часы печатаются
с запятой (`2,35`).

**Условия** (абзац или строка таблицы печатается, только если условие истинно):

| Условие | Когда |
|---|---|
| `{#odometer_faulty}` | одометр неисправен: абзац о пробеге по методике (прил. 9) |
| `{#has_analog1}`…`{#has_analog3}` | аналог заполнен и рыночная стоимость посчитана |
| `{#has_market}` | есть средняя цена аналогов: строки средней цены, торга и рыночной стоимости |
| `{#has_wear}` | износ автомобиля посчитан |
| `{#wear_by_price}` | модель выпускается: износ по ценам (п. 59) |
| `{#wear_combined}` | модель снята с производства: накопленный износ (п. 57, 62, 65, 66) |
| `{#has_markup}` | машине больше 5 лет: строки надбавки к ремонтным работам |
| `{#has_paint}`, `{#has_polish}` | есть окраска / полировка: строка в «Буёқлаш ишлари» |
| `{#has_tqy}` | начислена УТС: раздел с 5-жадвал `{#tqy_lines}` (`idx`, `label`, `pct`), `{tqy_pct}`, `{tqy_car_value}`, `{tqy_amount}` |
| `{#tqy_not_applicable}` | УТС включена, но не начисляется: абзац с `{tqy_reason}` |
| `{#has_manufacturer}`, `{#has_modification}`, `{#has_engine_specs}`, `{#has_paint_type}`, `{#has_seats_doors}` | необязательные данные о машине (MBS-15, п. 605.15) заполнены: строка в таблице идентификации (`{manufacturer}`, `{modification_text}`, `{engine_specs}`, `{paint_type}`, `{seats_doors_text}`) |
| `{#hourly_sources}…{/hourly_sources}` (абзацы) | СТО для нормо-часа в литературе: `{name}`, `{rate_text}`; без списка — «Samavtotexxizmat» |

**Фото:** `{%photo_1}`, `{%photo_2}`, `{%photo_3}`, `{%photo_4}`, `{%photo_5}`, `{%photo_6}`
(inline-изображения, модуль `docxtemplater-image-module-free`) и подписи
`{caption_1}`, `{caption_2}`, `{caption_3}`, `{caption_4}`, `{caption_5}`, `{caption_6}`.
Слот N получает фото со `photos.position = N`; размеры слотов — `SLOT_SIZE_INVENTORY`
в `src/modules/reports/reports.photo.slots.ts`. Фото с `position > 6` в документ не попадают.

## Как править шаблон

1. Правьте текст в Word, не трогая фигурные скобки, или воспроизводимо через
   `node scripts/docx-replace-text.cjs <in> <out> <rules.json>` (замена текста по
   всем XML-частям; Word часто режет слово на несколько `<w:r>`, проверяйте счётчики).
2. Разметка примера плейсхолдерами выполнена скриптами `scripts/markup-template.cjs`,
   затем `scripts/template-mbs15.cjs`, `scripts/template-works.cjs`, `scripts/template-tqy.cjs`, `scripts/template-details.cjs` и `scripts/template-damages.cjs`
   (все идемпотентны, общие функции в
   `scripts/docx-xml.cjs`; полезны как образец, если заказчик пришлёт новый документ-пример).
   Перед `markup-template.cjs` в исходном примере через `docx-replace-text.cjs` заменяли
   «мутахассис» на «эксперт» и убирали «МЧЖ» — скрипт ищет абзацы уже по новому тексту.
3. Если в шаблоне появились новые плейсхолдеры, увеличьте `TEMPLATE_VERSION` в
   `src/shared/services/fileStore.ts`: на проде шаблон лежит в Supabase Storage
   (`templates/v<N>/`), и без новой версии сервер продолжит брать старую копию.
4. После замены файла на сервере перезапустите бэкенд или загрузите шаблон через
   админку (`POST /api/admin/template` сбрасывает кэш).
5. Проверка: `npm test` — тесты `placeholderInventory` и `docGenerator.render`
   рендерят реальный шаблон с 0/1/15 строками в таблицах.
