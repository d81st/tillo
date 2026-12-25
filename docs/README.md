# Документы Tillo: что где искать

| Вопрос | Документ |
|---|---|
| Что это за проект и как запустить | [`README.md`](../README.md) в корне |
| Что сделано, что осталось, что ждёт владельца | [NEXT_STAGE.md](NEXT_STAGE.md) |
| Правила работы в репозитории, проверки, выкатка | [`CLAUDE.md`](../CLAUDE.md) |
| Что умеет каждый раздел и по каким правилам | [FEATURES.md](FEATURES.md) |
| Как устроен код и куда класть новое | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Как добавить отрасль | [ADD_INDUSTRY.md](ADD_INDUSTRY.md), коротко о модуле — [`modules/README.md`](../modules/README.md) |
| Замысел платформы: отрасли, устройства, деньги, решения владельца | [PLATFORM_PLAN.md](PLATFORM_PLAN.md) |
| Свой сайт и фирменный стиль бизнеса, API | [BRANDED_SITES.md](BRANDED_SITES.md), экраны клиентов — [`clients/README.md`](../clients/README.md) |
| Почему сделано именно так | [учебник](textbook/README.md) — глава на каждый шаг перестройки |

**ПК-клуб**

| Вопрос | Документ |
|---|---|
| Из чего состоит, как части общаются | [PC_CLUB_APP.md](PC_CLUB_APP.md) |
| Что сделать перед первым клубом: Windows, ключи, проверки | [PC_CLUB_LAUNCH.md](PC_CLUB_LAUNCH.md) |
| Встреча с владельцем клуба | [MEETING_PC_CLUB.md](MEETING_PC_CLUB.md) |
| Касса: команды и устройство | [`apps/hall/README.md`](../apps/hall/README.md), программа игрового ПК — [`apps/hall/pc/README.md`](../apps/hall/pc/README.md) |
| Договоры обмена между программами | [`contracts/README.md`](../contracts/README.md), принципы — [LINUX_PRINCIPLES.md](LINUX_PRINCIPLES.md) |

**Памятки**

| Вопрос | Документ |
|---|---|
| Копия базы и восстановление | [RESTORE.md](RESTORE.md) |
| Подключить Telegram | [TELEGRAM_SETUP.md](TELEGRAM_SETUP.md) |
| Бланк Word для автоэкспертизы | [EXPERTISE_TEMPLATE.md](EXPERTISE_TEMPLATE.md) |

[archive/](archive/README.md) — законченные планы и разборы. Читать, когда нужно узнать, почему решили так; как устроено сейчас — там не искать.

Ссылки проверяет `node scripts/docs-links.mjs`: путь к файлу, которого нет, — ошибка.
