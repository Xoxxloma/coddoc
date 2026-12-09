#!/usr/bin/env python3
"""run_assess_complexity — набор проб сложности через цепочку specs-assess: collect → субагент по заданию → merge.

    python run_assess_complexity.py [--runs 2] [--parallel 4] [--model claude-sonnet-5] [--only <документ>,…] [--out assess]

Документы — complexity-docs/<документ>/ (target.txt — какой файл оценивать). На прогон — песочница с копией coddoc/ и
скилла в .claude/skills/specs-assess; субагент получает задание словами SKILL.md (шаг 2) и только Read, Glob, Grep.
Итог — runs/complexity/<out>/<документ>/run-<n>/result.json: выход merge (specs-quality/11), цена, время.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
DOCS = os.path.join(HERE, "complexity-docs")
RUNS = os.path.join(HERE, "runs", "complexity")
SKILL = os.path.normpath(os.path.join(HERE, "..", "specs-assess"))

ALLOWED_TOOLS = ["Read", "Glob", "Grep"]
DENIED_TOOLS = ["Write", "Edit", "Bash", "PowerShell", "NotebookEdit", "WebFetch", "WebSearch", "Agent", "Task"]


def claude_exe():
    """Родной claude.exe: через claude.cmd задание с переводами строк портит cmd.exe."""
    shim = shutil.which("claude")
    native = os.path.join(os.path.dirname(shim), "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe")
    return native if os.path.exists(native) else shim


def task(doc_name: str):
    """Вид документа и путь к нему от корня песочницы (complexity-docs/<документ>/target.txt), папка документа."""
    with open(os.path.join(DOCS, doc_name, "target.txt"), encoding="utf-8") as handle:
        path = handle.read().strip()
    kind = "spec" if path.endswith("technical_specification.md") else "bt"
    return kind, path, path.rsplit("/", 1)[0]


def subagent_prompt(task_path: str) -> str:
    """Задание субагенту — цитата из шага 2 SKILL.md с подставленным путём."""
    with open(os.path.join(SKILL, "SKILL.md"), encoding="utf-8") as handle:
        text = handle.read()
    quote = re.search(r"\(подставь полные пути\):\n\n((?:> .*\n)+)", text).group(1)
    prompt = " ".join(line[2:].strip() for line in quote.splitlines())
    return prompt.replace("`<работа>/<task>`", task_path)


def run_cli(command: list[str], cwd: str, out_path: str, timeout: int = 1200) -> tuple[str, str]:
    """claude -p с выходом в файл: ответ забираем, как только в файле целый JSON, и гасим процесс с детьми. Сам он после
    ответа висит минутами (что-то в окружении держит его и трубу), поэтому выхода не ждём. Возвращает stdout и stderr."""
    err_path = out_path + ".err"
    with open(out_path, "wb") as out, open(err_path, "wb") as err:
        proc = subprocess.Popen(command, cwd=cwd, stdout=out, stderr=err)
        deadline = time.time() + timeout
        while proc.poll() is None and time.time() < deadline and not complete_json(out_path):
            time.sleep(2)
        if proc.poll() is None:
            if os.name == "nt":
                subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True)
            else:
                proc.kill()
            proc.wait(timeout=30)
    with open(out_path, encoding="utf-8") as handle, open(err_path, encoding="utf-8", errors="replace") as errors:
        return handle.read(), errors.read()


def complete_json(path: str) -> bool:
    """В файле уже целый JSON-ответ CLI: --output-format json пишет его одним куском в конце."""
    try:
        with open(path, encoding="utf-8") as handle:
            return isinstance(json.load(handle), dict)
    except (ValueError, OSError):
        return False


def run_script(args: list[str], cwd: str, timeout: int = 300) -> str:
    """Скрипт скилла (collect, merge): вывод и ошибки — в файл, stdin пустой. Через трубу capture_output процесс при
    нескольких параллельных прогонах не возвращает управление, хотя работу уже сделал. Возвращает вывод и ошибки."""
    with tempfile.TemporaryFile() as out:
        subprocess.run([sys.executable, "-I", *args], cwd=cwd, stdout=out, stderr=subprocess.STDOUT,
                       stdin=subprocess.DEVNULL, timeout=timeout)
        out.seek(0)
        return out.read().decode("utf-8", errors="replace")


def one_run(doc: str, number: int, model: str, out: str) -> str:
    kind, path, _folder = task(doc)
    run_dir = os.path.join(RUNS, out, doc, f"run-{number}")
    if os.path.exists(os.path.join(run_dir, "result.json")):
        return f"{doc} run-{number}: уже есть"
    shutil.rmtree(run_dir, ignore_errors=True)
    ws = os.path.join(run_dir, "ws")
    shutil.copytree(os.path.join(DOCS, doc, "coddoc"), os.path.join(ws, "coddoc"))
    os.makedirs(os.path.join(ws, ".git"))
    skill = os.path.join(ws, ".claude", "skills", "specs-assess")
    shutil.copytree(SKILL, skill, ignore=shutil.ignore_patterns("__pycache__"))
    collected = run_script([os.path.join(skill, "reference", "collect.py"), "--input", path], ws)
    work = next((line.split(": ", 1)[1] for line in collected.splitlines() if line.startswith("Работа: ")), None)
    if not work:
        return f"{doc} run-{number}: collect не дал работу: {collected}"
    with open(os.path.join(work, "collect.json"), encoding="utf-8") as handle:
        meta = json.load(handle)["documents"][0]
    started = time.time()
    command = [claude_exe(), "-p", subagent_prompt(os.path.join(work, meta["task"])), "--model", model,
               "--allowedTools", *ALLOWED_TOOLS, "--disallowedTools", *DENIED_TOOLS, "--output-format", "json",
               "--no-session-persistence"]
    stdout, stderr = run_cli(command, ws, os.path.join(run_dir, "cli.json"))
    try:
        answer = json.loads(stdout)
    except json.JSONDecodeError:
        return f"{doc} run-{number}: ответ CLI не JSON: {stderr[:200]}"
    with open(os.path.join(work, meta["answer"]), "w", encoding="utf-8") as handle:
        handle.write(answer.get("result") or "")
    check = run_script([os.path.join(skill, "reference", "merge.py"), "--work", work, "--check"], ws)
    merged = run_script([os.path.join(skill, "reference", "merge.py"), "--work", work], ws)
    output_path = os.path.join(ws, meta["output"])
    output = json.load(open(output_path, encoding="utf-8")) if os.path.exists(output_path) else None
    result = {"cost_usd": answer.get("total_cost_usd"), "seconds": round(time.time() - started), "model": model,
              "check": check, "merge": merged, "output": output}
    with open(os.path.join(run_dir, "result.json"), "w", encoding="utf-8") as handle:
        json.dump(result, handle, ensure_ascii=False, indent=1)
    if output is None:
        return f"{doc} run-{number}: merge не записал итог: {merged[-300:]}"
    complexity = output["document"]["complexity"]
    return (f"{doc} run-{number}: {result['seconds']} с, ${result['cost_usd'] or 0:.2f}, качество {output['document'].get('pct')}, "
            f"класс {complexity.get('class', '—')}")


def main(argv=None):
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    parser.add_argument("--runs", type=int, default=2)
    parser.add_argument("--parallel", type=int, default=4)
    parser.add_argument("--model", default="claude-sonnet-5")
    parser.add_argument("--only", help="документы через запятую")
    parser.add_argument("--out", default="assess")
    args = parser.parse_args(argv)
    docs = args.only.split(",") if args.only else sorted(os.listdir(DOCS))
    jobs = [(doc, number) for doc in docs for number in range(1, args.runs + 1)]
    with ThreadPoolExecutor(args.parallel) as pool:
        for line in pool.map(lambda job: one_run(*job, args.model, args.out), jobs):
            print(line, flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
