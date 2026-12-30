"""Names what an emulator asked of DNS and whom it called: packets.py CAPTURE [FROM_BYTE]

CAPTURE comes from the emulator's own -tcpdump option. Prints plain DNS questions, the addresses that
connections were opened to with whether they answered, and the size of the file, to start from next time.
"""
import collections, ipaddress, struct, sys


def packets(path, start):
    data = open(path, "rb").read()
    order = "<" if data[:4] in (b"\xd4\xc3\xb2\xa1", b"\x4d\x3c\xb2\xa1") else ">"
    at = max(start, 24)
    while at + 16 <= len(data):
        size = struct.unpack(order + "I", data[at + 8:at + 12])[0]
        if at + 16 + size > len(data):
            break
        yield data[at + 16:at + 16 + size]
        at += 16 + size
    print("next", at)


def read(path, start=0):
    asked, called, answered = collections.Counter(), collections.Counter(), collections.Counter()
    for p in packets(path, start):
        kind, ip = p[12:14], p[14:]
        if kind == b"\x08\x00":
            proto, source, to, rest = ip[9], ip[12:16], ip[16:20], ip[(ip[0] & 15) * 4:]
        elif kind == b"\x86\xdd":
            proto, source, to, rest = ip[6], ip[8:24], ip[24:40], ip[40:]
        else:
            continue
        if proto not in (6, 17) or len(rest) < 8:
            continue
        port_from, port_to = struct.unpack(">HH", rest[:4])
        if port_to in (53, 5353, 853) and port_to != 5353:
            q = rest[8:] if proto == 17 else rest[(rest[12] >> 4) * 4 + 2:]
            name, i = [], 12
            while i < len(q) and 0 < q[i] < 64:
                name.append(q[i + 1:i + 1 + q[i]].decode("latin1"))
                i += q[i] + 1
            if name:
                asked[".".join(name)] += 1
        if proto == 6 and rest[13] & 0x12 == 2:
            called[f"{ipaddress.ip_address(to)} {port_to}"] += 1
        if proto == 6 and rest[13] & 0x12 == 0x12:
            answered[f"{ipaddress.ip_address(source)} {port_from}"] += 1
    return asked, called, answered


if __name__ == "__main__":
    asked, called, answered = read(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 0)
    print("asked in the open:", ", ".join(sorted(asked)) or "nothing")
    print("called:", ", ".join(f"{to}{'' if answered[to] else ' (no answer)'}" for to in called) or "nobody")
