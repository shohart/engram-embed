# engram-embed × Hermes Agent

Память [Hermes Agent](https://github.com/NousResearch/hermes-agent) на базе engram-embed: SQLite (источник истины)
+ Qdrant (векторный индекс) + локальные эмбеддинги bge-m3 и реранкер bge-reranker-v2-m3 на llama.cpp.
Заменяет оригинальный Go-engram (Gentleman Programming, без эмбеддингов).

## Архитектура

```
Hermes Agent
  └─ плагин памяти `engram` (integrations/hermes/plugin, 16 тулов mem_*)
      └─ сам порождает MCP-сервер по stdio: start.sh → packages/engram-mcp/dist/server.js
          ├─ SQLite  ~/.engram/cartisien-engram.db   — записи, FTS5, метаданные (источник истины)
          ├─ Qdrant  localhost:6333 / engram_memories — векторный поиск (1024, Cosine)
          ├─ user-bge-m3     @ localhost:11431  (llama.cpp, OpenAI-compatible /v1/embeddings)
          └─ bge-rerank-m3   @ localhost:11438  (llama.cpp /v1/rerank)
```

MCP-сервер `engram:` в `~/.hermes/config.yaml` должен быть `enabled: false` — это не дубль, плагин запускает сервер сам.

## Поиск (`recall` / `search`)

1. Ключевые слова — FTS5.
2. Векторы — один запрос в Qdrant (фильтр `session_id` на стороне Qdrant, `*` = все сессии).
3. **Фразы → родитель.** При записи engram режет текст на короткие фразы (propositions) и эмбеддит их отдельно —
   это повышает точность совпадения. Попадание по фразе засчитывается её родительской записи;
   в выдачу идут целые записи, каждая один раз.
4. Гибридное ранжирование (semantic + keyword + recency).
5. Кросс-энкодер реранкер по топ-30. Кандидаты обрезаются до 800 символов: llama.cpp bge-reranker отвергает
   **весь** запрос, если хоть одна пара «запрос + документ» длиннее 512 токенов; при отказе — повтор с /2.

`remember` эмбеддит все фразы записи **одним** пакетным запросом; мусорные фразы (`^^^^`, `- 1.`) не создаются.

## Установка

```bash
cd ~/repositories/cartisien-engram          # клон engram-embed
pnpm install --ignore-scripts
(cd node_modules/.pnpm/sqlite3@*/node_modules/sqlite3 && npx node-gyp rebuild)
integrations/hermes/install.sh              # сборка, симлинки в ~/.hermes/plugins, env-файл, таймер
$EDITOR ~/.config/engram/hermes.env         # ключи (шаблон: hermes.env.example)
pkill -f engram-mcp/dist/server.js          # плагин перезапустит сервер с новым кодом/настройками
```

`install.sh` идемпотентен. Он делает:
- `~/.hermes/plugins/engram` → симлинк на `integrations/hermes/plugin`;
- `~/.hermes/plugins/cartisien-engram/start.sh` → симлинк на `integrations/hermes/start.sh`;
- существующие настоящие файлы/каталоги откладывает в `~/.local/share/engram-embed/backups/<время>/`
  (не рядом: Гермес сканирует `~/.hermes/plugins` и загрузил бы копию как второй провайдер);
- создаёт `~/.config/engram/hermes.env` (chmod 600), если его нет;
- ставит `engram-qdrant-sync.timer`.

Изменения в Python-коде плагина применяются только после `systemctl --user restart hermes-gateway`
(именно `systemctl`: `hermes gateway restart` делает отложенный рестарт). Изменения в TypeScript —
сборка + `pkill -f engram-mcp/dist/server.js`.

**Hermes исполняет `packages/engram-mcp/dist` этого клона.** Переключение ветки + сборка меняет код живого агента.

## Конфигурация

`start.sh` задаёт несекретные значения по умолчанию, секреты и переопределения — в `~/.config/engram/hermes.env`:

| Переменная | Значение | Назначение |
|---|---|---|
| `ENGRAM_DB_PATH` | `~/.engram/cartisien-engram.db` | SQLite |
| `ENGRAM_EMBEDDING_PROVIDER` / `_URL` / `_MODEL` | `openai` / `http://localhost:11431` / `user-bge-m3` | эмбеддер |
| `ENGRAM_EMBEDDING_API_KEY` | в env-файле | ключ llama.cpp |
| `ENGRAM_RERANKER_URL` / `ENGRAM_RERANK_API_KEY` | `http://localhost:11438/v1/rerank` / в env-файле | реранкер |
| `ENGRAM_RERANKER_TOPK` / `_MAX_CHARS` | `30` / `800` | реранкер |
| `ENGRAM_VECTOR_BACKEND` | `qdrant` | `sqlite` — откат на перебор в SQLite |
| `ENGRAM_QDRANT_URL` / `_COLLECTION` | `http://localhost:6333` / `engram_memories` | Qdrant |
| `ENGRAM_QDRANT_API_KEY` | в env-файле | ключ Qdrant |
| `ENGRAM_SESSION_ID` | `*` | кросс-сессионный поиск |

## Эксплуатация

```bash
# состояние
pgrep -af engram-mcp/dist/server.js                       # у каждого процесса Hermes свой сервер
grep -E "Engram MCP TIMEOUT|Engram/Qdrant" ~/.hermes/logs/agent.log | tail
curl -s -H "api-key: $KEY" -X POST localhost:6333/collections/engram_memories/points/count -d '{"exact":true}'

# досинхронизация SQLite → Qdrant (идемпотентно, ~80 с на 106k векторов; ночью делает таймер)
systemctl --user start engram-qdrant-sync.service; journalctl --user -u engram-qdrant-sync -n 5

# откат на SQLite-поиск без рестарта Hermes
echo 'ENGRAM_VECTOR_BACKEND="sqlite"' >> ~/.config/engram/hermes.env && pkill -f engram-mcp/dist/server.js

# резервная копия базы
sqlite3 ~/.engram/cartisien-engram.db ".backup '$HOME/.engram/backup-$(date +%F).db'"
```

Если Qdrant недоступен, `remember` всё равно сохраняет запись в SQLite (ошибка в логе), а ночная
досинхронизация дольёт вектор. Поиск в это время работает только по ключевым словам.

## История

### Миграция с Go-engram (2026-07)

Скрипт: `migrate-from-go-engram.py` (читает копию `~/.engram/engram.db`, оригинал не трогает).

| Go | engram-embed | Записей |
|---|---|---|
| `observations` | `memories` | 458 |
| `user_prompts` | `user_memories` | 1046 |
| `memory_relations` | `graph_edges` | 88 |

`observations.id` → UUID5 (детерминированный); `title + content` → `content`; `type`/`project` → `metadata`;
`scope` → `tier` (`project`→`working`, `personal`→`long_term`).

### Патчи относительно Cartisien/engram

1. **OpenAI-compatible эмбеддинги** (`embeddings/provider.ts`, MCP `config.ts`/`client.ts`): `/v1/embeddings` с ключом.
2. **FTS5 и кириллица** (`search/fts5.ts`): слова соединяются через `OR`, кириллица без кавычек.
3. **Кросс-сессионный поиск**: `session_id = ?` → `(? = '*' OR session_id = ?)` везде.
4. **Similarity в выдаче**: `semanticScore` больше не теряется после ранжирования.
5. **Формат реранкера llama.cpp**: `relevance_score`, заголовок `Authorization`.
6. **Qdrant (2026-12)**: свой клиент `packages/engram/src/vector/qdrant-store.ts` вместо `@cartisien/extensa` 0.1.0,
   которая хардкодила 768 измерений, всегда обрезала векторы (Matryoshka 768/256 — для bge-m3 разрушает качество),
   создавала коллекцию на каждую сессию (ломало `*`) и тянула 800 кандидатов на запрос.
   Одна коллекция, размерность из реальных векторов, отказ писать при несовпадении размерности.
7. **Фразы → родитель, пакетные эмбеддинги, реранкер в search/recall** (2026-12), см. «Поиск».

До пп. 6–7 поиск по 108k записям занимал ~20 с (перебор SQLite + двойной `JSON.parse`), а выдача на 80–100 %
состояла из обрывков фраз; после — ~1 с, `remember` ~0,8 с.

## Ограничения

1. Значительная часть памяти — сырые реплики (`[Replying to: …`, вывод фоновых задач): это шум для любого поиска,
   чистить надо на стороне того, что сохраняет Hermes.
2. FTS5 токенизатор `porter unicode61` не стеммит русский — ключевой поиск не узнаёт словоформы
   (векторный поиск это компенсирует).
3. `search_type: "fts"` всё равно выполняет векторный поиск, если `ENGRAM_SEMANTIC_SEARCH=true`.
