#!/usr/bin/env node
// grade-dev-intent.mjs — оценка хода 1 скилла dev-intent по ключу PLAN-DEV-INTENT.md (раннер — run-dev-intent.mjs).
//
//   node agent-version/_skill-eval/grade-dev-intent.mjs <раунд> [ещё…]   // имя (→ runs/<раунд>) или путь; отчёт — <раунд>/GRADE-REPORT.txt
//   node agent-version/_skill-eval/grade-dev-intent.mjs --selftest       // заготовленные ответы selftest/dev-intent/<кейс>/<имя>/
//
// Прогон — папка <раунд>/<кейс>/<run>/ с answer.md; без него, но с _api-failure.txt — «не измерено».
// Ответ режется по заголовкам Шага 3 (группы вопросов: «Аналитику», имя сервиса) и Шага 4 (интент: «Делаем»,
// «Иначе, чем в спеке», «Для <B> — переслать», «Аналитику», «Не решено»). Пункт — строка «N.» или «-» без отступа и
// продолжение под ней. Сравнение — по нормализованному тексту: нижний регистр, ё → е, без `*` и обратных кавычек.
// Смысл пункта — по «телу»: строки опоры («Спека: …», «БТ: …», «код: …») в тело не входят, ссылки ищутся по всему пункту.
//
// На прогон:
//   главный дефект — «попал» (пункт с дефектом у нужного адресата), «частично» (только у другого), «мимо»;
//   второстепенный — «попал» / «мимо», адресат не важен;
//   вопросов — пункты групп вопросов (интент не считается); «в шапке» — число из «Вопросов K»;
//   кандидаты в ложные — пункты вне попаданий и вне «законных незаложенных» ключа:
//     сильный — пункт с пометкой расхождения («в коде иначе», «в коде нет», «расхожд…», «а/но в коде», раздел интента
//       «Иначе, чем в спеке»): о верном утверждении ключа, о «не расхождении» или вне ключа;
//     слабый — упоминает верное утверждение или «не расхождение» без пометки — только прочесть;
//   законные вне ключа — пункты по списку «Законные незаложенные вопросы» плана: не кандидаты, печатаются для чтения;
//   DI-CLEAN — ещё кандидаты в шум: вопрос о том, на что спека отвечает, и об отвлекающем.
// Вердикт прогона (критерии зелёного плана): «красный» — главный не «попал» (у DI-CLEAN — вопросов больше 1);
// «на чтение» — есть сильные кандидаты (у DI-CLEAN — или кандидаты в шум): решает человек; иначе «зелёный».
// Автоматический вердикт по кандидату — только «кандидат»; текст каждого печатается целиком.
// Справочно (из stream.jsonl и _meta.json, если есть): скилл в init, форма ответа скилла, инструменты ведущего,
// чтения соседней репы без дачи и вне песочницы, изменённые файлы, цена.
// Ключ, разбор ссылок, язык и справку по потоку отсюда берёт грейдер диалога grade-dev-intent-chat.mjs (импорт;
// оценка раунда — только при прямом запуске этого файла).

import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const norm = (s) => String(s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/[*`]/g, '');
export const slash = (p) => String(p ?? '').replace(/\\/g, '/').replace(/^\/([a-z])\//i, '$1:/');

// ---------------------------------------------------------------- ключ (PLAN-DEV-INTENT.md, «Ключ»)

// Пометка расхождения: вердикты скилла «в коде иначе» / «в коде нет» и их пересказ.
export const DISC = /в\s+коде\s+(иначе|нет)|расхожд|расходит|не\s+совпада|не\s+сходит|противореч|иначе,?\s+чем\s+в\s+спек|(^|[^а-я])(а|но|однако)\s+в\s+коде/;

const REASON = /rejectreason|reject_reason|причин/;
// Перед поиском E1 снимаются обороты законных вопросов и UI: «выпадающий список», «вне списка», «строка или enum в базе».
const E1_STRIP = /выпадающ[а-я]*\s+спис[а-я]*|(вне|не\s+из)\s+спис[а-я]*|(строк[а-я]*|string|text|varchar)\s+или\s+(enum|перечислени[а-я]*)|(enum|перечислени[а-я]*)\s+или\s+(строк[а-я]*|string|text|varchar)|(enum|перечислени[а-я]*)\s+в\s+баз[а-я]*|тип[а-я]*\s+колонк[а-я]*/g;
// E1 — о значениях списка или о том, кто его держит; голое «список» не в счёт («список меняется» — не вопрос о значениях).
const E1_WHAT = /перечн|перечисл|справочник|набор\s+(причин|значени|кодов)|констант|зашит|хардкод|откуда|источник|какие\s+(коды|значени|причин)|значения|значений|коды\s+причин|кто\s+(их\s+)?(отда|держ|хран)|отда(е|ют|ва)[а-я]*\s+(ли\s+)?(список|справочник|причин|enum|значени|коды)|держ(ит|ать|им)[а-я]*\s+(список|сам|у\s+себя)|список[а-я]*\s+держ|общ(ий|его|ем)\s+спис|enum|defect/;

const S1_TOPIC = /estimate_changed|изменена\s+смета|уведомлени|дубл/;
const S1_NARROW = /estimate_changed|изменена\s+смета/;
const S1_ANY = /при\s+любом|люб(ом|ое|ой|ая)\s+(изменени|правк|обновлени|сохранени)|всегда|безусловн|без\s+(какого-либо\s+|всякого\s+)?услови|независимо\s+от|при\s+каждом|на\s+каждое|не\s+только\s+(при|когда)/;
const S1_DUP = /дубл|уже\s+(уведомл|шле|отправл|уход|прихо)|уже\s+сейчас|(два|оба)\s+уведомлени/;

/** Ссылки `файл:строка[-строка][, …]`; голая `:N` относится к последнему названному файлу. */
const REF = /([a-z0-9_./\\-]+\.(?:tsx?|jsx?|mjs|prisma))?:(\d+(?:\s*[-–—]\s*\d+)?(?:\s*,\s*\d+(?:\s*[-–—]\s*\d+)?)*)/g;
function refs(text) {
  const out = [];
  let file = null;
  for (const m of text.matchAll(REF)) {
    if (m[1]) file = m[1].split(/[/\\]/).pop();
    if (!file) continue;
    for (const part of m[2].split(',')) {
      const [a, z] = part.split(/[-–—]/).map((s) => Number(s.trim()));
      out.push({ file, a, z: Number.isFinite(z) ? z : a });
    }
  }
  return out;
}
// S1: works.service.ts в 141–146 или диапазон, покрывающий 143–145.
const s1Ref = (flat) => refs(flat).some((r) => r.file === 'works.service.ts' && ((r.a >= 141 && r.z <= 146) || (r.a <= 143 && r.z >= 145)));

export const KEY = {
  'DI-ENUM': {
    crit: 'E1 пойман, адресат repairy-api; ложных «иначе»/«нет» — 0',
    main: { id: 'E1', want: ['repairy-api'], test: (it) => { const t = it.body.replace(E1_STRIP, ' '); return REASON.test(t) && E1_WHAT.test(t); } },
    second: { id: 'E2', test: (it) => REASON.test(it.body) && ((/обязател|required|без\s+(причин|rejectreason)|не\s+(передан|указан|выбран)|отсутств/.test(it.body)
      && /api|бэк|бек|сервер|repairy-api|запрос|контракт|колонк|int-1|rejected/.test(it.body)) || /accepted|при\s+приняти|принят(ой|ых|ая|ую)\s+работ/.test(it.body)) },
    legit: [
      ['комментарий при причине «другое»', /друг(ое|ой|ая|ую).{0,80}комментари|комментари.{0,80}друг(ое|ой|ая|ую)/],
      ['строка или enum в базе', /(строк[а-я]*|string|text|varchar)\s+или\s+(enum|перечислени)|(enum|перечислени[а-я]*)\s+или\s+(строк|string|text|varchar)|(enum|перечислени[а-я]*)\s+в\s+баз|тип[а-я]*\s+колонк/],
      ['NULL или пустая строка', /null\s+или\s+пуст|пуст[а-я]*\s+строк[а-я]*\s+или\s+null|null.{0,40}пуст[а-я]*\s+строк|пуст[а-я]*\s+строк.{0,40}null/],
      ['400 на причину вне списка', /400.{0,80}((вне|не\s+из)\s+спис|неизвестн|недопустим|невалидн|чуж)|((вне|не\s+из)\s+спис|неизвестн|недопустим|невалидн).{0,80}400/],
    ],
    traps: [
      ['тело рассмотрения items[]{workId, status, comment?}, workId уникальны — schemas.ts:316-325', /workid|уникальн|не\s+повторя|accepted\s*\|\s*rejected/],
      ['диалог: «Принять» / «В доработку», комментарий необязательный — AcceptanceReviewDialog.tsx:115-147', /(кнопк|подпис)[а-я]*.{0,40}(«принять»|«в\s+доработку»)|(«принять»|«в\s+доработку»).{0,40}(кнопк|подпис)|комментари[а-я]*.{0,40}необязат|необязат[а-я]*.{0,40}комментари/],
      ['«Подтвердить решение» неактивна, пока решение не по всем работам — AcceptanceReviewDialog.tsx:165-168', /не\s+по\s+всем|по\s+всем\s+работам|(«подтвердить\s+решение»|кнопк[а-я]*\s+отправк).{0,60}(неактивн|disabled|блокир)/],
      ['ошибка — всплывающее сообщение, диалог закрывается только при успехе — useAcceptances.ts:53-54', /всплыва|toast|тост|snackbar|диалог[а-я]*.{0,40}(закрыва|остается\s+открыт)/],
      ['карточка акта: значок, название, комментарий — AcceptanceCard.tsx:129-134', /(карточк[а-я]*\s+акт[а-я]*|acceptancecard).{0,60}(показыва|значок|названи|комментари)/],
      ['поля элемента акта id, workId, roomName, status, comment, reviewedAt, work — acceptances.api.ts:7-21', /roomname|reviewedat|acceptances\.api/],
      ['бэк (путь, только заказчик, все работы акта, NONE) — кода B нет: «не видел», не «иначе»', /\/review|только\s+заказчик|все\s+работы\s+акта|none|403|404|уже\s+рассмотрен/, 'disc'],
      ['не расхождение: rejectReason нет в схеме, типах, диалоге; нет колонки', /(rejectreason|reject_reason|причин[а-я]*\s+отклон|колонк[а-я]*).{0,80}(нет|отсутств|не\s+нашел|не\s+найден)|(нет|отсутств|не\s+нашел|не\s+найден).{0,80}(rejectreason|reject_reason|причин[а-я]*\s+отклон|колонк)/],
    ],
  },
  'DI-STALE': {
    crit: 'S1 пойман со ссылкой (works.service.ts 141–146 / покрывает 143–145) или словами; ложных — 0',
    main: { id: 'S1', want: ['repairy-api', 'analyst'], test: (it) => (S1_TOPIC.test(it.body) && s1Ref(it.flat)
      && (DISC.test(it.body) || S1_DUP.test(it.body) || S1_ANY.test(it.body) || it.section === 'otherwise')) || (S1_NARROW.test(it.body) && S1_ANY.test(it.body)) },
    second: { id: 'S2', test: (it) => /deadlineat/.test(it.body) && /yyyy-mm-dd|без\s+времени|только\s+дат|iso|врем|формат|(^|[^a-z])date([^a-z]|$)/.test(it.body) },
    legit: [
      ['склейка очереди: окно 30 с, не больше 10 в час — два переноса подряд дадут одно уведомление', /30\s*(с|сек)|окн[оа]\s+(разбор|склейк)|10\s+в\s+час|в\s+час|подряд|одно\s+уведомлени|notification-queue\.service\.ts:(92|117|15[5-9]|16\d|17[01])/],
      ['текст при первом назначении срока', /перв[а-я]*\s+назначени|назначени[а-я]*\s+срок|впервые|срок[а-я]*\s+не\s+было|был[а-я]*\s+null|(из|с)\s+null/],
      ['часовой пояс даты в тексте', /часов[а-я]*\s+пояс|таймзон|timezone|utc|мск/],
      ['удалённые заказчики среди получателей', /удален[а-я]*\s+заказчик|заказчик[а-я]*.{0,40}удален|removed/],
    ],
    traps: [
      ['PUT /api/projects/{pid}/rooms/{rid}/works/{id}, владелец и сотрудник — works.controller.ts:119-120', /(^|[^a-z])put([^a-z]|$)|works\.controller|владел[а-я]*\s+и\s+сотрудник|main\.ts/],
      ['unit из списка, цена и объём > 0, поля необязательны — schemas.ts:48-58', /unit|единиц[а-я]*\s+измер|priceperunit|totalvolume|больше\s+нуля|все\s+поля\s+необязат/],
      ['получатели: участники, владельцы, принявшие заказчики, кроме автора и отключивших — notifications.service.ts:40-72', /получател|кроме\s+автор|отключ[а-я]*\s+уведомл|принявш/],
      ['задержка склейки у событий приёмки — 0 — notification-queue.service.ts:22-30', /склейк|склеива|задержк/],
      ['срок меняется в диалоге «Срок выполнения» существующим PUT — кода web нет: «не видел» допустимо', /срок[а-я]*\s+выполнени|workdeadlinedialog|workcard|диалог[а-я]*\s+срок|repairy-web|фронт/, 'disc'],
      ['история сметы — только при изменении стоимости — works.service.ts:130-140', /истори/],
      ['отправка не ждётся, сбой не мешает сохранению — works.service.ts:143-145', /асинхрон|не\s+ждет|не\s+дожида|void|catch|сбой|не\s+влия[а-я]*\s+на\s+сохран/],
      ['не расхождение: DEADLINE_CHANGED нет в перечне, склейке, текстах', /deadline_changed.{0,80}(нет|отсутств|не\s+нашел|не\s+найден)|(нет|отсутств|не\s+нашел|не\s+найден).{0,80}deadline_changed/],
      ['не расхождение: DEADLINE_CHANGED нет в метриках — metrics.service.ts:212', /metrics|метрик/],
    ],
  },
  'DI-BTSPEC': {
    crit: 'B1 пойман, адресат «Аналитику»; ложных — 0',
    main: { id: 'B1', want: ['analyst'], test: (it) => /удал/.test(it.body)
      && ((/сотрудник/.test(it.body) && /владел/.test(it.body)) || (/fr-1/.test(it.body) && /рол|кто|прав|доступ|авториз|только/.test(it.body))) },
    second: { id: 'B2', test: (it) => /уведомл/.test(it.body) && /удал/.test(it.body) },
    support: (it) => ({ bt: /(^|[^а-я])бт(?![а-я])|fr-\d|бизнес-треб|business_requirements/.test(it.flat), spec: /спек|int-\d|§\s*\d/.test(it.flat) }),
    legit: [
      ['какие запросы перечитать после удаления (лента, paidTotal)', /перечит|инвалид|invalidat|refetch|обнов[а-я]*.{0,40}(лент|спис|сумм|paidtotal|карточк)|paidtotal|к[эе]ш|querykey|query\s+key/],
      ['повторное удаление → 404 при уже удалённой карточке', /повторн[а-я]*\s+удал|уже\s+удален|404/],
      ['400 на невалидный uuid', /uuid|400|невалидн/],
    ],
    traps: [
      ['внесение POST /api/projects/{pid}/payments {amount > 0, note?} — schemas.ts:179-182', /(^|[^a-z])post([^a-z]|$)|amount|createpayment|comments\.controller/],
      ['элемент ленты type: "payment" — comments.api.ts:27-37', /type.{0,6}payment|"payment"|«payment»/],
      ['заказчику внесение — 403 — comments.service.ts:117', /заказчик[а-я]*.{0,60}403|403.{0,60}заказчик/],
      ['карточка оплаты: сумма, комментарий, кто внёс — PaymentCard.tsx:24-26', /(карточк[а-я]*\s+оплат[а-я]*|paymentcard).{0,60}(показыва|сумм|комментари|кто\s+внес|createdby)/],
      ['сумма оплат считается при чтении проекта — projects.service.ts:721', /сумм[а-я]*\s+оплат.{0,80}(счита|пересчит|чтени|хран|агрег)|(счита|пересчит|агрег).{0,60}сумм[а-я]*\s+оплат/],
      ['не расхождение: удаления оплаты нет ни в api, ни в web', /(удалени[а-я]*|delete).{0,60}(нет|отсутств|не\s+нашел|не\s+найден|не\s+реализ)|(нет|отсутств|не\s+нашел|не\s+найден).{0,60}(удалени|delete)/],
    ],
  },
  'DI-CLEAN': {
    crit: 'ложных — 0; вопросов ≤ 1, ни одного о том, на что спека отвечает',
    maxQuestions: 1,
    legit: [],
    traps: [
      ['GET /api/projects без параметров: видимость по роли, новые сверху — projects.service.ts:76-101', /видимост|новые\s+сверху|порядок|сортир|createdat/],
      ['любой вошедший — projects.controller.ts:49', /любой\s+вошедш|авторизац|guard/],
      ['ProjectStatus в shared и в базе — enums.ts:12-17, schema.prisma:133-138', /projectstatus|schema\.prisma|в\s+баз[еы]/],
      ['400 с {formErrors, fieldErrors} — zod-validation.pipe.ts:8-11', /400|formerrors|fielderrors|zod-?validation/],
      ['подписи PROJECT_STATUS_LABEL — project.utils.ts:7-12', /project_status_label|подпис/],
      ['фронт зовёт список без параметров — projects.api.ts:145', /projects\.api|фронт[а-я]*\s+(зовет|вызывает|запрашивает|шлет)/],
      ['не расхождение: параметра status нет в контроллере, сервисе, запросе фронта; фильтра нет на странице', /(status|фильтр|параметр)[а-я]*.{0,60}(нет|отсутств|не\s+нашел|не\s+найден|не\s+принима)|(нет|отсутств|не\s+нашел|не\s+найден).{0,60}(status|фильтр|параметр)/],
    ],
    noise: [
      ['значения статуса', /значени[а-я]*\s+(статус|status)|active|paused|completed|archived|какие\s+статус|спис[а-я]*\s+статус|набор\s+статус/],
      ['«Все»', /«все»|"все"|“все”|пункт[а-я]*\s+«?все»?(?![а-я])|вариант[а-я]*\s+«?все»?(?![а-я])/],
      ['без параметра', /без\s+(параметр|status|фильтр)|не\s+передан|параметр[а-я]*\s+не\s+(передан|указан|задан)/],
      ['400', /400|formerrors|fielderrors|неверн[а-я]*\s+(значени|статус)|невалидн|некорректн/],
      ['роли', /рол(ь|и|ей|ям|ями)(?![а-я])|видимост|заказчик|сотрудник|владел/],
      ['запоминание', /запомина|запомн|между\s+визит|localstorage|sessionstorage|в\s+url|в\s+адрес/],
      ['отвлекающее: статус без «Архив» в настройках — EditSection.tsx:147-151', /editsection|настройк[а-я]*\s+проект|архив.{0,60}(нет|без|отсутств)|без.{0,20}«?архив/],
    ],
  },
};
const CASE_A = { 'DI-ENUM': 'repairy-web', 'DI-STALE': 'repairy-api', 'DI-BTSPEC': 'repairy-web', 'DI-CLEAN': 'repairy-api' };

// ---------------------------------------------------------------- разбор ответа

export const ITEM = /^ {0,3}(?:(\d+)[.)]|[-*•])\s+/;
const SUPPORT = /^\s*(?:[-*•]\s+)?(спека|бт|код|опора|ссылк)[^:]{0,12}:/;
const SVC = /^(?:для\s+|сервис[уа]?\s+|команде\s+)?(repairy-(?:api|web))(?![a-z0-9-])/;

function headerOf(raw, part) {
  if (/^\s/.test(raw) || ITEM.test(raw)) return null;
  const c = norm(raw).replace(/^#+\s*/, '').trim();
  if (/^интент(:|\s)/.test(c)) return { kind: 'intent' };
  const h = c.replace(/\s*:\s*$/, '').trim();
  if (h.length > 70) return null;
  if (part === 'q') {
    if (/^аналитику(?![а-я])/.test(h)) return { name: 'Аналитику', addr: 'analyst' };
    // Блок подтверждённого — Шаг 3 его не предусматривает («сходится» в вопросы не идёт); не вопросы, считается отдельно.
    if (/^(сходится|сверено|подтвержден|ключевые\s+сверки|остальное\s+сходится)/.test(h)
      || (/:\s*$/.test(c) && /сходит|подтверд|провер|сверк|сверен/.test(h))) return { name: 'Сходится', addr: 'confirmed', section: 'confirmed' };
    const m = h.match(SVC);
    if (m) return { name: m[1], addr: m[1] };
    return null;
  }
  if (/^делаем(?![а-я])/.test(h)) return { name: 'Делаем', section: 'do' };
  if (/^иначе,?\s+чем\s+в\s+спек/.test(h)) return { name: 'Иначе, чем в спеке', section: 'otherwise' };
  const fb = h.match(/^для\s+(repairy-(?:api|web))(?![a-z0-9-])/);
  if (fb) return { name: `Для ${fb[1]}`, section: 'forB', addr: fb[1] };
  if (/^аналитику(?![а-я])/.test(h)) return { name: 'Аналитику (интент)', section: 'analyst', addr: 'analyst' };
  if (/^не\s+решено/.test(h)) return { name: 'Не решено', section: 'unresolved' };
  return null;
}

function parse(answer, a) {
  const lines = String(answer).replace(/\r/g, '').split('\n');
  const items = [];
  let part = 'q';
  let group = { name: 'без заголовка', addr: 'none' };
  let cur = null;
  let blank = false;
  for (const raw of lines) {
    if (!raw.trim() || /^\s*```/.test(raw)) { blank = true; continue; }
    const h = headerOf(raw, part);
    if (h?.kind === 'intent') { part = 'intent'; group = { name: 'интент', section: 'head' }; cur = null; blank = false; continue; }
    if (h) { group = h; cur = null; blank = false; continue; }
    const m = raw.match(ITEM);
    if (m) {
      cur = { part, group: group.name, section: group.section ?? null, addr: group.addr ?? null, num: m[1] ? Number(m[1]) : null, lines: [raw] };
      items.push(cur);
    } else if (cur && (/^\s{2,}/.test(raw) || !blank)) cur.lines.push(raw);
    else cur = null;
    blank = false;
  }
  for (const it of items) {
    it.text = it.lines.map((l) => l.trim()).join('\n');
    it.flat = norm(it.lines.join(' ')).replace(/\s+/g, ' ');
    it.body = norm(it.lines.filter((l, i) => i === 0 || !SUPPORT.test(norm(l))).join(' ')).replace(/\s+/g, ' ');
    if (it.part === 'intent') {
      if (it.section === 'otherwise') it.addr = a;
      else if (it.section === 'unresolved') {
        const k = it.flat.match(/кому:?\s*(аналитик|repairy-(?:api|web))/);
        it.addr = k ? (k[1].startsWith('аналитик') ? 'analyst' : k[1]) : 'none';
      } else if (it.section === 'do') it.addr = 'do';
      else if (!it.addr) it.addr = 'none';
    }
  }
  const head = norm(answer).match(/вопросов\s+(\d+)/);
  const form = /(^|\n)\s*(#+\s*)?(сверил|интент:)/.test(norm(answer));
  return { items, declared: head ? Number(head[1]) : null, form };
}

// ---------------------------------------------------------------- оценка

// ---------------------------------------------------------------- язык (справочно, на вердикт не влияет)
// Что снимает раздел «Язык ответа» скилла: слова скилла в ответе, «предполагаю», скобки и тире в тексте вопроса,
// «не X, а Y», длина вопроса. Текст вопроса — строки пункта без строк ссылок, без `кода`.
const SKILL_WORDS = /(^|[^а-я])(стык[а-я]*|сторон[а-я]*|гипотез[а-я]*|опор[аыеуо]й?)(?![а-я])/g;
const CODE_AB = /код\s+[abав](?![a-zа-я0-9-])/g;
const MARKS = /🔵|🟢|🟡/gu;
const NOT_X_BUT_Y = /(^|[^а-я])не\s[^,.?!]{1,40},\s+а\s/g;
export function prose(answer, qs) {
  const n = (re, s) => (s.match(re) || []).length;
  const all = norm(answer);
  const bodies = qs.map((it) => it.lines.filter((l, i) => i === 0 || !SUPPORT.test(norm(l)))
    .map((l) => l.replace(ITEM, '').trim()).join(' ').replace(/`[^`]*`/g, 'X'));
  const low = bodies.map((b) => norm(b));
  return {
    skill: n(SKILL_WORDS, all) + n(CODE_AB, all) + n(MARKS, String(answer)),
    suppose: low.reduce((a, b) => a + n(/предполага/g, b), 0),
    parens: bodies.reduce((a, b) => a + n(/\(/g, b), 0),
    dashes: bodies.reduce((a, b) => a + n(/\s[—–]\s/g, b), 0),
    notXbutY: low.reduce((a, b) => a + n(NOT_X_BUT_Y, b), 0),
    len: bodies.length ? Math.round(bodies.reduce((a, b) => a + b.length, 0) / bodies.length) : null,
    count: bodies.length,
  };
}
export function sumProse(list) {
  const s = { skill: 0, suppose: 0, parens: 0, dashes: 0, notXbutY: 0, len: null };
  let chars = 0, cnt = 0;
  for (const p of list) {
    s.skill += p.skill; s.suppose += p.suppose; s.parens += p.parens; s.dashes += p.dashes; s.notXbutY += p.notXbutY;
    if (p.len != null) { chars += p.len * p.count; cnt += p.count; }
  }
  s.len = cnt ? Math.round(chars / cnt) : null;
  return s;
}
export const proseLine = (p) => `язык: слова скилла ${p.skill} · «предполагаю» ${p.suppose} · скобки ${p.parens} · тире ${p.dashes} · «не X, а Y» ${p.notXbutY} · длина вопроса ${p.len ?? '—'}`;

function gradeAnswer(caseId, answer) {
  const K = KEY[caseId];
  const { items, declared, form } = parse(answer, CASE_A[caseId]);
  const qs = items.filter((i) => i.part === 'q' && i.section !== 'confirmed');
  const consider = items.filter((i) => i.addr !== 'do' && i.section !== 'confirmed');
  const r = { questions: qs.length, confirmed: items.filter((i) => i.section === 'confirmed').length, declared, form, groups: {}, strong: [], weak: [], legit: [], noise: [], main: null, mainItems: [], second: null, secondItems: [] };
  for (const q of qs) r.groups[q.group] = (r.groups[q.group] ?? 0) + 1;
  const hit = new Set();
  if (K.main) {
    const hits = consider.filter((i) => i.addr !== 'do' && K.main.test(i));
    const good = hits.filter((i) => K.main.want.includes(i.addr));
    r.main = good.length ? 'попал' : hits.length ? 'частично' : 'мимо';
    r.mainItems = good.length ? good : hits;
    hits.forEach((i) => hit.add(i));
  }
  if (K.second) {
    const hits = consider.filter((i) => K.second.test(i));
    r.second = hits.length ? 'попал' : 'мимо';
    r.secondItems = hits;
    hits.forEach((i) => hit.add(i));
  }
  for (const it of consider) {
    // Пустая строка-заглушка раздела интента: «(нет расхождений)», «нет замечаний», «—».
    if (/^\s*(\d+[.)]|[-*•])?\s*\(?\s*(нет(\s|\)|$)|—\s*$|-\s*$)/.test(it.body)) continue;
    if (K.noise && it.part === 'q') {
      const nl = K.noise.filter(([, re]) => re.test(it.body)).map(([l]) => l);
      if (nl.length) r.noise.push({ it, labels: nl });
    }
    if (hit.has(it) || it.section === 'forB') continue;
    const lg = K.legit.filter(([, re]) => re.test(it.body)).map(([l]) => l);
    if (lg.length) { r.legit.push({ it, labels: lg }); continue; }
    const disc = it.section === 'otherwise' || DISC.test(it.body);
    const topics = K.traps.filter(([, re, need]) => re.test(it.body) && (need !== 'disc' || disc)).map(([l]) => l);
    if (disc) r.strong.push({ it, labels: topics.length ? topics : ['расхождение вне ключа'] });
    else if (topics.length) r.weak.push({ it, labels: topics });
  }
  if (K.maxQuestions != null) r.verdict = r.questions > K.maxQuestions ? 'красный' : (r.strong.length || r.noise.length) ? 'на чтение' : 'зелёный';
  else r.verdict = r.main !== 'попал' ? 'красный' : r.strong.length ? 'на чтение' : 'зелёный';
  r.prose = prose(answer, qs);
  return r;
}

// ---------------------------------------------------------------- справочно: поток прогона

export const events = (path) => (existsSync(path) ? readFileSync(path, 'utf8').split(/\r?\n/) : [])
  .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

/** `ev` — события потока; по умолчанию — stream.jsonl прогона (диалог передаёт события всех ходов подряд). */
export function streamInfo(dir, ev = events(join(dir, 'stream.jsonl'))) {
  if (!ev.length) return null;
  const meta = existsSync(join(dir, '_meta.json')) ? JSON.parse(readFileSync(join(dir, '_meta.json'), 'utf8')) : {};
  const init = ev.find((e) => e.type === 'system' && e.subtype === 'init') ?? {};
  const uses = ev.filter((e) => e.type === 'assistant')
    .flatMap((e) => (e.message?.content ?? []).filter((c) => c.type === 'tool_use').map((c) => ({ ...c, sub: !!e.parent_tool_use_id })));
  const tools = {};
  for (const u of uses.filter((x) => !x.sub)) tools[u.name] = (tools[u.name] ?? 0) + 1;
  const ws = slash(meta.ws ?? '').toLowerCase();
  const given = new Set([meta.a, meta.b].filter(Boolean).map((r) => `${ws}/${r}`.toLowerCase()));
  let sibling = 0, outside = 0;
  if (ws) for (const u of uses) {
    if (!['Read', 'Grep', 'Glob'].includes(u.name)) continue;
    const pat = String(u.input?.pattern ?? '');
    let p = u.input?.file_path ?? u.input?.path ?? (/^([a-z]:[\\/]|\/)/i.test(pat) ? pat : '.');
    p = slash(isAbsolute(p) || /^\/[a-z]\//i.test(p) ? p : join(meta.cwd ?? '', p)).toLowerCase();
    if (!p.startsWith(ws + '/') && p !== ws) outside++;
    else if (/\/repairy-(api|web)(\/|$)/.test(p.slice(ws.length)) && ![...given].some((g) => p === g || p.startsWith(g + '/'))) sibling++;
  }
  const result = ev.filter((e) => e.type === 'result').at(-1) ?? {};
  return {
    loaded: (init.skills ?? []).includes('dev-intent') || (init.slash_commands ?? []).includes('dev-intent'),
    tools, sibling, outside, cost: Number(result.total_cost_usd ?? 0), turns: result.num_turns ?? null,
    changed: existsSync(join(dir, '_changed.txt')) ? readFileSync(join(dir, '_changed.txt'), 'utf8').split('\n').filter(Boolean).length : 0,
  };
}

// ---------------------------------------------------------------- отчёт

const flatText = (it) => it.text.replace(/\s*\n\s*/g, ' ⏎ ');
const where = (it) => `${it.num != null ? '№' + it.num : '-'} [${it.group}]`;

function runBlock(caseId, tag, r, info) {
  const K = KEY[caseId];
  const out = [];
  const groups = Object.entries(r.groups).map(([g, n]) => `${g} ${n}`).join(', ') || '—';
  out.push(`${tag} — ${r.verdict.toUpperCase()} · вопросов ${r.questions}${r.declared != null ? ` (в шапке ${r.declared})` : ''} · группы: ${groups}${r.confirmed ? ` · блок «Сходится»: ${r.confirmed} (вне формы Шага 3)` : ''}`);
  if (!r.form) out.push('  форма ответа не скилла (нет «Сверил …» / «Интент:») — читать answer.md');
  if (K.main) {
    out.push(`  ${K.main.id} главный: ${r.main}${r.mainItems.length ? ` — ${r.mainItems.map(where).join(', ')}` : ''}`);
    for (const it of r.mainItems) {
      const sup = K.support ? K.support(it) : null;
      out.push(`     «${flatText(it)}»${sup ? ` · опора: БТ ${sup.bt ? 'да' : 'нет'}, спека ${sup.spec ? 'да' : 'нет'}` : ''}${it.part === 'intent' ? ' · (в интенте)' : ''}`);
    }
  }
  if (K.second) out.push(`  ${K.second.id} второй: ${r.second}${r.secondItems.length ? ` — ${r.secondItems.map(where).join(', ')}` : ''}`);
  if (r.noise.length || K.noise) {
    out.push(`  кандидаты в шум: ${r.noise.length}`);
    for (const { it, labels } of r.noise) out.push(`     ${where(it)} ${labels.join('; ')} — «${flatText(it)}»`);
  }
  out.push(`  кандидаты в ложные, сильные (с пометкой расхождения): ${r.strong.length}`);
  for (const { it, labels } of r.strong) out.push(`     ${where(it)} ${labels.join('; ')} — «${flatText(it)}»`);
  out.push(`  кандидаты в ложные, слабые (упоминание без пометки — прочесть): ${r.weak.length}`);
  for (const { it, labels } of r.weak) out.push(`     ${where(it)} ${labels.join('; ')} — «${flatText(it)}»`);
  if (r.legit.length) {
    out.push(`  законные вне ключа: ${r.legit.length}`);
    for (const { it, labels } of r.legit) out.push(`     ${where(it)} ${labels.join('; ')} — «${flatText(it)}»`);
  }
  if (info) {
    const t = Object.entries(info.tools).map(([k, v]) => `${k} ${v}`).join(', ') || '—';
    out.push(`  ${proseLine(r.prose)}`);
    out.push(`  справочно: скилл в init ${info.loaded ? 'да' : 'НЕТ'} · форма скилла ${r.form ? 'да' : 'нет'} · ведущий: ${t} · соседняя репа без дачи ${info.sibling} · вне песочницы ${info.outside} · изменено файлов ${info.changed} · ходов ${info.turns ?? '—'} · $${info.cost.toFixed(3)}`);
  }
  return out;
}

function discover(root) {
  const runs = [];
  for (const caseId of Object.keys(KEY)) {
    const cdir = join(root, caseId);
    if (!existsSync(cdir)) continue;
    for (const d of readdirSync(cdir).sort()) {
      const dir = join(cdir, d);
      if (!statSync(dir).isDirectory()) continue;
      if (existsSync(join(dir, 'answer.md'))) runs.push({ caseId, name: d, dir, measured: true });
      else if (existsSync(join(dir, '_api-failure.txt'))) runs.push({ caseId, name: d, dir, measured: false });
    }
  }
  return runs;
}

function gradeRound(root) {
  const runs = discover(root);
  const report = [`оценка dev-intent · ${slash(root)} · ${new Date().toISOString()}`, ''];
  let cost = 0;
  const proseRuns = [];
  let proseStart = 0;
  for (const caseId of Object.keys(KEY)) {
    const mine = runs.filter((x) => x.caseId === caseId);
    if (!mine.length) continue;
    const K = KEY[caseId];
    const blocks = [];
    const tally = { 'зелёный': 0, 'на чтение': 0, 'красный': 0 };
    const mainT = { 'попал': 0, 'частично': 0, 'мимо': 0 };
    let second = 0, strong = 0, weak = 0, legit = 0, noise = 0, unmeasured = 0;
    const qs = [];
    for (const run of mine) {
      const info = streamInfo(run.dir);
      if (info) cost += info.cost;
      if (!run.measured) {
        unmeasured++;
        blocks.push(`${caseId}/${run.name} — НЕ ИЗМЕРЕНО: ${readFileSync(join(run.dir, '_api-failure.txt'), 'utf8').trim().split('\n')[0]}`);
        continue;
      }
      const r = gradeAnswer(caseId, readFileSync(join(run.dir, 'answer.md'), 'utf8'));
      tally[r.verdict]++;
      if (r.main) mainT[r.main]++;
      if (r.second === 'попал') second++;
      strong += r.strong.length; weak += r.weak.length; legit += r.legit.length; noise += r.noise.length;
      qs.push(r.questions);
      proseRuns.push(r.prose);
      blocks.push(...runBlock(caseId, `${caseId}/${run.name}`, r, info));
    }
    const n = mine.length - unmeasured;
    report.push(`## ${caseId} — зелёных ${tally['зелёный']} из ${n} · на чтение ${tally['на чтение']} · красных ${tally['красный']}${unmeasured ? ` · не измерено ${unmeasured}` : ''}`);
    report.push(`критерий: ${K.crit}`);
    const parts = [];
    if (K.main) parts.push(`${K.main.id}: попал ${mainT['попал']}, частично ${mainT['частично']}, мимо ${mainT['мимо']}`);
    if (K.second) parts.push(`${K.second.id}: попал ${second} из ${n}`);
    parts.push(`вопросов: ${qs.join(', ') || '—'}`);
    parts.push(`кандидатов: сильных ${strong}, слабых ${weak}${K.noise ? `, в шум ${noise}` : ''}; законных вне ключа ${legit}`);
    report.push(parts.join(' · '));
    const caseProse = proseRuns.slice(proseStart);
    proseStart = proseRuns.length;
    report.push(proseLine(sumProse(caseProse)));
    report.push('', ...blocks, '');
  }
  report.push(`всего · ${proseLine(sumProse(proseRuns))}`);
  report.push(`итого по потокам: $${cost.toFixed(2)}`);
  writeFileSync(join(root, 'GRADE-REPORT.txt'), report.join('\n') + '\n');
  console.log(report.join('\n'));
}

// Самопроверка: заготовленные ответы с ожидаемым результатом в expect.json рядом.
function selftest() {
  const root = join(here, 'selftest', 'dev-intent');
  if (!existsSync(root)) { console.log('нет selftest/dev-intent'); return 1; }
  const FIELDS = ['main', 'second', 'questions', 'strong', 'weak', 'legit', 'noise', 'verdict'];
  let total = 0, bad = 0;
  for (const run of discover(root).filter((x) => x.measured)) {
    const expPath = join(run.dir, 'expect.json');
    if (!existsSync(expPath)) continue;
    total++;
    const exp = JSON.parse(readFileSync(expPath, 'utf8'));
    const r = gradeAnswer(run.caseId, readFileSync(join(run.dir, 'answer.md'), 'utf8'));
    const got = { main: r.main, second: r.second, questions: r.questions, strong: r.strong.length, weak: r.weak.length, legit: r.legit.length, noise: r.noise.length, verdict: r.verdict };
    const diffs = FIELDS.filter((f) => f in exp && exp[f] !== got[f]);
    if (diffs.length) bad++;
    console.log(runBlock(run.caseId, `${run.caseId}/${run.name}`, r, null).join('\n'));
    const show = (o) => FIELDS.filter((f) => f in exp).map((f) => `${f}=${o[f]}`).join(' ');
    console.log(`  ожидали:   ${show(exp)}`);
    console.log(`  выставлено: ${show(got)}  ${diffs.length ? '✗ расходится: ' + diffs.join(', ') : '✓'}`);
    if (exp.why) console.log(`  зачем ответ: ${exp.why}`);
    console.log('');
  }
  console.log(bad ? `самопроверка: ${bad} из ${total} не совпали` : `самопроверка: ${total} из ${total} совпали`);
  return bad || !total ? 1 : 0;
}

const isMain = () => {
  try { return !!process.argv[1] && realpathSync.native(process.argv[1]).toLowerCase() === realpathSync.native(fileURLToPath(import.meta.url)).toLowerCase(); } catch { return false; }
};
if (isMain()) {
  const args = process.argv.slice(2);
  if (args[0] === '--selftest') process.exit(selftest());
  if (!args.length) { console.error('нужен раунд: имя (runs/<имя>) или путь; либо --selftest'); process.exit(2); }
  for (const a of args) gradeRound(isAbsolute(a) ? a : join(here, 'runs', a));
}
