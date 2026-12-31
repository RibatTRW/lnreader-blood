"""Both engines through the same C functions."""
import ctypes as C


class Refused(Exception):
    pass


class Engine:
    def __init__(self, name, path):
        self.name, self.path = name, str(path)
        lib = C.CDLL(str(path), mode=C.RTLD_LOCAL)
        ptr, text, num, big = C.c_void_p, C.c_char_p, C.c_int, C.c_int64
        for fn, gives, takes in [
            ("open", num, [text, C.POINTER(ptr)]),
            ("close", num, [ptr]),
            ("errmsg", text, [ptr]),
            ("extended_errcode", num, [ptr]),
            ("exec", num, [ptr, text, ptr, ptr, ptr]),
            ("prepare_v2", num, [ptr, text, num, C.POINTER(ptr), C.POINTER(ptr)]),
            ("step", num, [ptr]),
            ("finalize", num, [ptr]),
            ("busy_timeout", num, [ptr, num]),
            ("bind_int64", num, [ptr, num, big]),
            ("bind_double", num, [ptr, num, C.c_double]),
            ("bind_text", num, [ptr, num, text, num, C.c_ssize_t]),
            ("column_count", num, [ptr]),
            ("column_type", num, [ptr, num]),
            ("column_int64", big, [ptr, num]),
            ("column_double", C.c_double, [ptr, num]),
            ("column_blob", ptr, [ptr, num]),
            ("column_bytes", num, [ptr, num]),
            ("column_name", text, [ptr, num]),
            ("column_decltype", text, [ptr, num]),
            ("changes64", big, [ptr]),
            ("last_insert_rowid", big, [ptr]),
            ("get_autocommit", num, [ptr]),
            ("update_hook", ptr, [ptr, ptr, ptr]),
            ("rollback_hook", ptr, [ptr, ptr, ptr]),
        ]:
            made = getattr(lib, "sqlite3_" + fn)
            made.restype, made.argtypes = gives, takes
            setattr(self, fn, made)


ROW, DONE = 100, 101
KEEP = C.CFUNCTYPE(None, C.c_void_p, C.c_int, C.c_char_p, C.c_char_p, C.c_int64)


class Db:
    def __init__(self, engine, path, wait_ms=5000):
        self.e, self.at = engine, C.c_void_p()
        self.heard = []
        if engine.open(str(path).encode(), C.byref(self.at)):
            why = self.why()
            engine.close(self.at)
            raise Refused(why)
        engine.busy_timeout(self.at, wait_ms)

    def listen(self):
        """Notes every change the engine reports, as the port's own C file asks for them."""
        self.hook = KEEP(lambda _, op, db, table, row: self.heard.append((op, table.decode(), row)))
        self.e.update_hook(self.at, C.cast(self.hook, C.c_void_p), None)

    def why(self):
        return f"{self.e.errmsg(self.at).decode('utf8', 'replace')} ({self.e.extended_errcode(self.at)})"

    def close(self):
        if self.e.close(self.at):
            raise Refused(self.why())

    def run(self, sql):
        if self.e.exec(self.at, sql.encode(), None, None, None):
            raise Refused(self.why())

    def ask(self, sql, values=()):
        """Names, declared types and rows of one statement."""
        e, st = self.e, C.c_void_p()
        if e.prepare_v2(self.at, sql.encode(), -1, C.byref(st), None):
            raise Refused(self.why())
        if not st:
            return [], [], []
        try:
            for at, v in enumerate(values, 1):
                if isinstance(v, int):
                    e.bind_int64(st, at, v)
                elif isinstance(v, float):
                    e.bind_double(st, at, v)
                elif v is not None:
                    raw = v.encode()
                    e.bind_text(st, at, raw, len(raw), -1)
            width = range(e.column_count(st))
            names = [e.column_name(st, i).decode() for i in width]
            types = [(e.column_decltype(st, i) or b"").decode() for i in width]
            rows = []
            while (rc := e.step(st)) == ROW:
                rows.append(tuple(self._cell(st, i) for i in width))
            if rc != DONE:
                raise Refused(self.why())
            return names, types, rows
        finally:
            e.finalize(st)

    def _cell(self, st, i):
        kind = self.e.column_type(st, i)
        if kind == 1:
            return self.e.column_int64(st, i)
        if kind == 2:
            return self.e.column_double(st, i)
        if kind == 5:
            return None
        at = self.e.column_blob(st, i)
        size = self.e.column_bytes(st, i)
        raw = C.string_at(at, size) if size else b""
        return raw.decode("utf8", "replace") if kind == 3 else raw
