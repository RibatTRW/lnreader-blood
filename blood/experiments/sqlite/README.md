# Blood's SQLite beside C SQLite

Blood ships an SQLite written in Blood, `bsqlite`. This folder finishes what LNReader needs of it, builds it as a drop-in `libsqlite3` and compares every answer with the C SQLite the app uses.

The app does not use any of this. It keeps C SQLite.

## Run

```bash
python3 compare.py                    # everything
python3 compare.py recorded threads   # only these parts
```

It builds both engines first, prints every difference in full and ends with 1 when one is not listed in `known.json`, or when a listed one no longer appears, unless it is marked `sometimes`. You need Linux, Python 3, curl, unzip, clang 23 with lld, and Blood at the version in `../../versions.env`. Everything lands in `out/`. A first build takes about a minute on 16 cores and 3 GB of memory.

| Part       | What it does                                                                                                                                                                                  |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `recorded` | sends the 13,217 statements LNReader's own code sent while its tests ran to both engines, compares every answer, then lets C SQLite check each of the 303 files and compares every stored row |
| `port`     | runs the port's data tests over each engine, unchanged down to `parts/data/c/sqlite.c`, then replays every call they made on both and compares the answers                                    |
| `cuts`     | cuts Blood's log at 900 chosen bytes and kills 100 writers, then checks that both engines read a sound library in the state C SQLite has before or after that write                           |
| `threads`  | opens and writes one database from eight threads and checks that no write is lost                                                                                                             |
| `speed`    | times nine library tasks and lists each that takes more than twice as long as in C                                                                                                            |
| `broken`   | breaks Blood's engine in three ways and checks that `recorded` notices a lost index entry, a wrong order and a lost commit, and that `cuts` and `threads` notice the lost commit              |

Run `speed` with nothing else on the computer.

## What is here

- `patches/`: our changes to `bsqlite`, one patch per subject, on the commit named in `build.sh`. Blood is MIT licensed: `LICENSE-BLOOD.txt`. The last patch follows [grierj/blood-sqlite](https://github.com/grierj/blood-sqlite), also MIT: `LICENSE-BLOOD-SQLITE.txt`.
- `known.json`: the differences that remain, each with its reason.
- `broken/`: the three faults that `broken` builds in.
- `recorded.jsonl.xz`: one database per line, each a list of statements with their values. The tests that made them use invented novels.
- `record.c`: wraps C SQLite to note the calls of the port's tests.

## What still differs

`known.json` holds what the comparison itself meets. One more matters to LNReader, which groups chapters by local day: `localtime` uses the offset of the moment the database was opened, so times on the other side of a summer-time change are an hour off.

Tried by hand, these differ too. None is among the recorded statements:

- Renaming a table is refused when a trigger is on it or names it. Triggers on other tables no longer matter.
- A recursive `WITH` works with `UNION ALL` only. One with `UNION`, `ORDER BY` or `LIMIT` is refused.
- A correlated subquery in a grouped `SELECT` works when only `HAVING` reads aggregates and `HAVING` holds no subquery. Other such queries are refused.
- When `UPDATE ... FROM` finds several rows for one, Blood takes the first and C SQLite the last. SQLite's documentation leaves the choice open.
- A missing column and a missing table after a comma are refused as "not found", without the name. A view or trigger whose name is taken is refused as a syntax error.
- Rows that tie under a descending `ORDER BY` can come in another order.
- When a later row of one `INSERT` is refused, C's update hook has already heard of the earlier ones. Blood's has not.

To change the engine, apply the patches to that commit, commit there, and write them again with `git format-patch`, without the name and date lines.

## A faster version we tried

[grierj/blood-sqlite](https://github.com/grierj/blood-sqlite) is `bsqlite` with much of its reading and writing rebuilt for speed. We moved the first seven patches to its commit `f093a62fa3c4` and compared both. It also gives C SQLite's answer to all 13,217 recorded statements, but it is no faster at LNReader's work, except for the last row. These are the middle times of seven runs of `speed.c` in turns, on Linux x86_64, in milliseconds:

| Task                              | C SQLite | Patches 1 to 7 | The same on grierj/blood-sqlite | Patches 1 to 8 |
| --------------------------------- | -------- | -------------- | ------------------------------- | -------------- |
| add 1,000 novels                  | 0.57     | 2.44           | 2.90                            | 2.75           |
| add 5,000 chapters with a trigger | 13.2     | 51.1           | 51.4                            | 50.2           |
| list 5,000 chapters               | 1.11     | 3.50           | 3.43                            | 3.30           |
| library sorted by name            | 0.42     | 0.58           | 0.59                            | 0.58           |
| count unread per novel            | 2.16     | 4.10           | 4.77                            | 4.23           |
| search names                      | 0.85     | 1.07           | 1.03                            | 1.08           |
| mark one chapter read             | 0.014    | 0.009          | 0.010                           | 0.009          |
| mark 5,000 chapters read          | 3.74     | 30.4           | 30.3                            | 30.0           |
| make the four triggers again      | 0.14     | 0.33           | 0.20                            | 0.20           |

The last row drops and makes four triggers, as LNReader does at every start. Patch 8 brings that part over; the rest stays with Blood's own version. In the other rows the runs of the last three columns overlap, with two exceptions on grierj/blood-sqlite: counting unread is slower, and searching names is a little faster than with patches 1 to 8, though not than with patches 1 to 7.

- Its faster way to add rows leaves out tables with `AUTOINCREMENT`, as Blood's does. All five of LNReader's tables have it.
- Its own figures compare it with SQLite engines written in Rust and Go, not with C SQLite. Some of them open the file as "trusted", which skips checking each index against its table. Doing that here changed the work of the first eight tasks by less than 1%.
