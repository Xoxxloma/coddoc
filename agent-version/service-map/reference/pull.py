# pull.py — подтянуть клоны сервисов из манифеста и назвать, чьи карточки разошлись с кодом. Без модели.
#
#   python3 pull.py <services> <manifest>
#
# По каждой репе манифеста (куски одной репы — одна репа): fetch upstream текущей ветки и fast-forward — только если
# у upstream есть новые коммиты, своих коммитов нет, в репе нет локальных правок, HEAD на ветке с upstream. Хуки,
# подмодули, автообслуживание выключены; пароль не спрашивается. Иначе клон не трогается, причина — в таблице.
# По каждой строке манифеста: `commit:` карточки против HEAD по путям строки → ИЗМЕНИЛСЯ | СВЕЖО | НЕТ ОТМЕТКИ |
# ПРОПУЩЕН | НЕДОСТУПЕН. Печатает таблицу, строку «перечитать: …» и границу. Карточки и манифест не пишет.
#
# head_of(<пути>) — для plan.py: коммит HEAD репы сервиса до чтения кода, если в путях нет локальных правок; иначе "-".
# plan.py пишет его в `services/.work/<name>/commit.txt`, promote.py ставит в шапку строкой `commit:`.
from __future__ import annotations

import sys

sys.dont_write_bytecode = True
import os
import re
import shutil
import subprocess
import tempfile

try:
    import keys as K
except ImportError:
    print("скилл установлен не целиком: нет %s/keys.py" % os.path.dirname(os.path.abspath(__file__)).replace("\\", "/"))
    sys.exit(2)

FETCH_TIMEOUT = 60  # секунд на fetch
MERGE_TIMEOUT = 300  # секунд на fast-forward (большая репа — много файлов)
LOCAL_TIMEOUT = 60  # секунд на локальную команду git
SHA_RE = re.compile(r"\A[0-9a-f]{40}(?:[0-9a-f]{24})?\Z")


class NoGit(Exception):
    pass


_HOOKS = None


def _hooks_dir() -> str:
    """Пустая папка для core.hooksPath: ни один хук репы (post-merge, reference-transaction…) не запускается."""
    global _HOOKS
    if _HOOKS is None:
        _HOOKS = tempfile.mkdtemp(prefix="sm-pull-hooks-")
    return _HOOKS


def _drop_hooks_dir() -> None:
    global _HOOKS
    if _HOOKS is not None:
        shutil.rmtree(_HOOKS, ignore_errors=True)
        _HOOKS = None


def git(top: str, *args: str, timeout: int = LOCAL_TIMEOUT, env=None) -> subprocess.CompletedProcess:
    """git в папке top: stdin закрыт, хуки, fsmonitor, подмодули и автообслуживание выключены."""
    cmd = ["git", "--no-optional-locks", "--literal-pathspecs",
           "-c", "core.hooksPath=" + _hooks_dir(), "-c", "core.fsmonitor=false",
           "-c", "submodule.recurse=false", "-c", "fetch.recurseSubmodules=false",
           "-c", "gc.auto=0", "-c", "maintenance.auto=false",
           "-C", K.fpath(top)] + list(args)
    try:
        return subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout, env=env)
    except FileNotFoundError:
        raise NoGit() from None


def out(done: subprocess.CompletedProcess) -> str:
    return done.stdout.decode("utf-8", "replace").strip()


def last_err(done: subprocess.CompletedProcess) -> str:
    """Причина из stderr: первая строка `fatal:`/`error:` (хвост у git — подсказки), иначе последняя."""
    ls = [x.strip() for x in done.stderr.decode("utf-8", "replace").splitlines() if x.strip()]
    for x in ls:
        if x.startswith(("fatal:", "error:")):
            return x
    return ls[-1] if ls else "код %d" % done.returncode


def net_env(top: str) -> dict:
    """Агент не ответит ни на пароль https, ни на окно Git Credential Manager, ни на вопрос ssh про новый хост."""
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never")
    if not (env.get("GIT_SSH_COMMAND") or env.get("GIT_SSH")) and git(top, "config", "--get", "core.sshCommand").returncode:
        env["GIT_SSH_COMMAND"] = "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10"
    return env


def toplevel(p: str) -> str:
    """Корень репы, в которой лежит папка p; "" — не репозиторий."""
    done = git(p, "rev-parse", "--show-toplevel")
    return out(done) if done.returncode == 0 else ""


def pathspecs(top: str, paths: list) -> list:
    """Пути строки манифеста — относительно корня репы, через `/`; путь, равный корню, — `.`."""
    res = []
    for p in paths:
        r = os.path.relpath(os.path.realpath(K.fpath(p)), os.path.realpath(K.fpath(top))).replace("\\", "/")
        res.append(r)
    return res


def in_head(top: str, specs: list) -> bool:
    """Каждый путь строки есть в дереве HEAD: папка в .gitignore чужой репы или не закоммиченная — не под git."""
    return all(git(top, "cat-file", "-e", "HEAD:" + ("" if s == "." else s)).returncode == 0 for s in specs)


def head_of(paths: list) -> str:
    """Коммит HEAD репы сервиса, если все пути в одной репе и в них нет локальных правок (и неотслеживаемых файлов
    вне .gitignore); иначе "-". Ничего не печатает и не падает."""
    try:
        tops = set()
        for p in paths:
            t = toplevel(p) if K.is_dir(p) else ""
            if not t:
                return "-"
            tops.add(os.path.normcase(os.path.realpath(t)))
        if len(tops) != 1:
            return "-"
        top = toplevel(paths[0])
        h = git(top, "rev-parse", "--verify", "-q", "HEAD^{commit}")
        sha = out(h)
        if h.returncode != 0 or not SHA_RE.match(sha):
            return "-"
        ps = pathspecs(top, paths)
        if not in_head(top, ps):
            return "-"
        st = git(top, "status", "--porcelain", "--", *ps)
        if st.returncode != 0 or out(st) != "":
            return "-"
        return sha
    except (NoGit, OSError, subprocess.SubprocessError):
        return "-"
    finally:
        _drop_hooks_dir()


def write_head(paths: list, dst: str) -> None:
    """head_of → файл dst одной строкой; сбой записи молча — отметки тогда просто не будет."""
    try:
        K.write_text(dst, head_of(paths) + "\n")
    except OSError:
        pass


# ---------------------------------------------------------------------------------------------------------------
# Манифест и шапка карточки — построчно, без YAML-библиотеки.

def clean_val(v: str) -> str:
    v = re.sub(r"[ \t]+#.*\Z", "", v.strip())
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        v = v[1:-1]
    return v.strip()


def manifest_rows(lines: list) -> list:
    """[{name, path, type}] по порядку манифеста. Поле строки — ключ на отступе её первого ключа; строки глубже
    (блок `notes: |`) не читаются."""
    rows: list = []
    cur = None
    ind = -1
    for ln in lines:
        ln = ln.rstrip("\r")
        m = re.match(r"([ \t]*)-[ \t]+([A-Za-z_]+):[ \t]*(.*)\Z", ln)
        if m:
            cur = {"name": "", "path": "", "type": ""}
            rows.append(cur)
            ind = len(m.group(1)) + 2
            if m.group(2) in cur:
                cur[m.group(2)] = clean_val(m.group(3))
            continue
        if cur is None:
            continue
        m = re.match(r"( *)([A-Za-z_]+):[ \t]*(.*)\Z", ln)
        if m and len(m.group(1)) == ind and m.group(2) in cur:
            cur[m.group(2)] = clean_val(m.group(3))
    return [r for r in rows if r["name"]]


def card_head(p: str) -> dict:
    """Поля шапки карточки (между первыми `---`): commit, type."""
    res = {"commit": "", "type": ""}
    try:
        ls = K.read_lines(p)
    except OSError:
        return res
    if not ls or ls[0].rstrip("\r") != "---":
        return res
    for ln in ls[1:]:
        ln = ln.rstrip("\r")
        if ln == "---":
            break
        m = re.match(r"(commit|type):[ \t]*(.*)\Z", ln)
        if m:
            res[m.group(1)] = clean_val(m.group(2))
    return res


# ---------------------------------------------------------------------------------------------------------------
# Подтянуть одну репу.

def pull_repo(top: str) -> dict:
    """→ {branch, note, pulled, skip}: skip — причина, по которой клон не тронут ("" — тронут или трогать нечего)."""
    r = {"branch": "", "note": "", "pulled": 0, "skip": ""}
    br = git(top, "symbolic-ref", "-q", "--short", "HEAD")
    if br.returncode != 0:
        r["branch"] = "—"
        r["skip"] = "HEAD не на ветке (detached)"
        return r
    b = out(br)
    r["branch"] = b
    up = git(top, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}")
    if up.returncode != 0:
        r["skip"] = "у ветки %s нет upstream" % b
        return r
    upname = out(up)
    remote = out(git(top, "config", "--get", "branch.%s.remote" % b))
    if remote and remote != ".":
        try:
            f = git(top, "fetch", "--quiet", "--no-recurse-submodules", remote, timeout=FETCH_TIMEOUT, env=net_env(top))
            if f.returncode != 0:
                r["skip"] = "%s не обновлён: %s" % (remote, last_err(f))
        except subprocess.TimeoutExpired:
            r["skip"] = "%s не обновлён: нет ответа за %d с" % (remote, FETCH_TIMEOUT)
        dh = git(top, "symbolic-ref", "-q", "--short", "refs/remotes/%s/HEAD" % remote)
        if dh.returncode == 0 and out(dh) and out(dh) != upname:
            r["note"] = "не основная ветка (основная — %s)" % out(dh)
    if r["skip"]:
        return r
    cnt = out(git(top, "rev-list", "--left-right", "--count", "HEAD...@{u}")).split()
    if len(cnt) != 2:
        r["skip"] = "не сравнить с %s" % upname
        return r
    ahead, behind = int(cnt[0]), int(cnt[1])
    if behind == 0:
        return r
    if ahead > 0:
        r["skip"] = "ветка разошлась с %s (своих коммитов %d, чужих %d)" % (upname, ahead, behind)
        return r
    st = git(top, "status", "--porcelain", "--untracked-files=no")
    if st.returncode != 0:
        r["skip"] = "git status: %s" % last_err(st)
        return r
    dirty = [x for x in out(st).splitlines() if x.strip()]
    if dirty:
        r["skip"] = "локальные правки: %d файл(ов)" % len(dirty)
        return r
    try:
        m = git(top, "merge", "--ff-only", "--quiet", "--no-stat", "@{u}", timeout=MERGE_TIMEOUT)
    except subprocess.TimeoutExpired:
        r["skip"] = "fast-forward не закончился за %d с — проверьте клон руками" % MERGE_TIMEOUT
        return r
    if m.returncode != 0:
        r["skip"] = "fast-forward не прошёл: %s" % last_err(m)
        return r
    r["pulled"] = behind
    return r


# ---------------------------------------------------------------------------------------------------------------

def main() -> int:
    c = K.start()
    if len(c.args) < 2 or not c.args[0] or not c.args[1]:
        sys.stderr.write("pull.py: <services> <manifest>\n")
        return 2
    svc, man = c.args[0].rstrip("/\\"), c.args[1]
    if not (K.is_dir(svc) and K.is_file(man)):
        print("НЕТ ПАПКИ ИЛИ МАНИФЕСТА")
        return 2
    root = os.path.dirname(os.path.abspath(K.fpath(svc)))
    rows = manifest_rows(K.read_lines(man))
    if not rows:
        print("в манифесте нет сервисов")
        return 0

    try:
        git(root, "--version")
    except NoGit:
        print("нет git — подтянуть нечем: нужен установленный git")
        return 3

    repos: dict = {}   # корень → итог pull_repo
    order: list = []
    table: list = []   # (имя, статус, ветка, что)
    reread: list = []
    try:
        for row in rows:
            name = row["name"]
            raw = [p.strip() for p in row["path"].split(",") if p.strip()]
            paths = [os.path.normpath(os.path.join(root, K.fpath(p))) for p in raw]
            gone = [r for r, a in zip(raw, paths) if not os.path.isdir(a)]
            if not raw or gone:
                what = "нет папки " + ", ".join(gone) if gone else "у строки нет path"
                table.append((name, "НЕДОСТУПЕН", "—", what + " — карточка может быть старее кода"))
                continue
            tls = [toplevel(p) for p in paths]
            keys = {os.path.normcase(os.path.realpath(t)) for t in tls if t}
            if not all(tls) or len(keys) != 1:
                why = "не репозиторий git" if not all(tls) else "пути строки — в разных репах"
                table.append((name, "ПРОПУЩЕН", "—", why + " — карточка может быть старее кода"))
                continue
            top = tls[0]
            key = keys.pop()
            if not in_head(top, pathspecs(top, paths)):
                table.append((name, "ПРОПУЩЕН", "—", "не под git: путь в .gitignore или не закоммичен"
                              " — карточка может быть старее кода"))
                continue
            if key not in repos:
                repos[key] = pull_repo(top)
                order.append(key)
            rp = repos[key]
            notes = []
            if rp["pulled"]:
                notes.append("клон подтянут: +%d коммит(ов)" % rp["pulled"])
            if rp["note"]:
                notes.append("ветка %s — %s" % (rp["branch"], rp["note"]))

            card = svc + "/" + name + ".md"
            if not K.is_file(card):
                table.append((name, "НЕТ ОТМЕТКИ", rp["branch"], "; ".join(["карточки нет"] + notes)))
                reread.append(name)
                continue
            ch = card_head(card)
            if row["type"] and ch["type"] and row["type"] != ch["type"]:
                table.append((name, "ИЗМЕНИЛСЯ", rp["branch"],
                              "; ".join(["type: в карточке %s, в манифесте %s" % (ch["type"], row["type"])] + notes)))
                reread.append(name)
                continue
            sha = ch["commit"]
            if not SHA_RE.match(sha):
                table.append((name, "НЕТ ОТМЕТКИ", rp["branch"], "; ".join(["в карточке нет commit:"] + notes)))
                reread.append(name)
                continue
            older = "подтяните клон, карточку не перечитывайте"
            if git(top, "cat-file", "-e", sha + "^{commit}").returncode != 0:
                if rp["skip"]:
                    table.append((name, "ПРОПУЩЕН", rp["branch"], "; ".join(
                        ["коммита карточки %s нет в клоне, клон не подтянут: %s — %s" % (sha[:7], rp["skip"], older)]
                        + notes)))
                    continue
                table.append((name, "ИЗМЕНИЛСЯ", rp["branch"],
                              "; ".join(["коммита карточки %s нет в истории клона" % sha[:7]] + notes)))
                reread.append(name)
                continue
            head = out(git(top, "rev-parse", "HEAD"))
            if head != sha and git(top, "merge-base", "--is-ancestor", "HEAD", sha).returncode == 0:
                why = "клон старее карточки (%s)" % sha[:7]
                if rp["skip"]:
                    why += ", не подтянут: " + rp["skip"]
                table.append((name, "ПРОПУЩЕН", rp["branch"], "; ".join([why + " — " + older] + notes)))
                continue
            ps = pathspecs(top, paths)
            d = git(top, "diff", "--quiet", sha, "HEAD", "--", *ps)
            if d.returncode == 1:
                n = out(git(top, "rev-list", "--count", sha + "..HEAD", "--", *ps)) or "?"
                what = "%s коммит(ов) в путях после %s" % (n, sha[:7])
                if rp["skip"]:
                    notes.append("клон не подтянут: " + rp["skip"])
                table.append((name, "ИЗМЕНИЛСЯ", rp["branch"], "; ".join([what] + notes)))
                reread.append(name)
            elif d.returncode == 0:
                if rp["skip"]:
                    table.append((name, "ПРОПУЩЕН", rp["branch"],
                                  "; ".join([rp["skip"] + " — карточка может быть старее кода"] + notes)))
                else:
                    table.append((name, "СВЕЖО", rp["branch"], "; ".join(notes)))
            else:
                table.append((name, "ПРОПУЩЕН", rp["branch"],
                              "git diff: %s — карточка может быть старее кода" % last_err(d)))
    finally:
        _drop_hooks_dir()

    pulled = sum(1 for k in order if repos[k]["pulled"])
    skipped = sum(1 for k in order if repos[k]["skip"])
    print("реп %d: подтянуто %d, не тронуто %d (только fast-forward; хуки и подмодули выключены)" % (len(order), pulled, skipped))
    print("")
    print("| сервис | статус | ветка | что |")
    print("|---|---|---|---|")
    for name, st, br, what in table:
        print("| %s | %s | %s | %s |" % (name, st, br or "—", what.replace("|", "\\|") or "—"))
    print("")
    if reread:
        print("перечитать: `service-map %s`" % " ".join('"%s"' % n if re.search(r"\s", n) else n for n in reread))
    else:
        print("перечитать нечего")
    print("не видно: правки вне путей строки манифеста (общие библиотеки, другие папки репы) — по ним сервис не перечитывается.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
