# stockroom-api

Учёт оборудования на складах: единицы оборудования с инвентарными номерами, склады, выдача сотрудникам, приём
на склад, ремонт, перемещение между складами, отметка утери. Смену статуса единицы публикует в шину
(`assets.status-changed`), её читают `helpdesk-sync` и `stockroom-web` (через `notify-gw`).

Роли — из заголовков шлюза (`x-user-id`, `x-user-role`): `employee`, `storekeeper`, `auditor`, `admin`.
Фиче-флаги — переменная `FEATURE_FLAGS`, имена через запятую (`src/common/feature-flags.ts`).

Запуск: `npm run migrate && npm start`. Переменные — `DATABASE_URL`, `BUS_URL`, `HR_URL`, `FEATURE_FLAGS`.
