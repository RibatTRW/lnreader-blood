package io.github.ribattrw.lnreaderblood;

import java.nio.charset.StandardCharsets;

/** The door into Blood. */
public final class Native {
    private Native() {}

    private static native byte[] run(byte[] op, byte[] arg);

    /** Runs {@code part.name} in Blood on this thread; see {@link #start} for the stack it needs. */
    public static byte[] call(String op, byte[] arg) {
        byte[] out = run(op.getBytes(StandardCharsets.UTF_8), arg);
        if (out == null) throw new IllegalArgumentException("no Blood part answers " + op);
        return out;
    }

    public static String ask(String op, String arg) {
        return new String(call(op, arg.getBytes(StandardCharsets.UTF_8)), StandardCharsets.UTF_8);
    }

    /** Blood keeps large values on the stack, and Android's usual 1 MB thread overflows. */
    public static Thread start(String name, Runnable work) {
        Thread t = new Thread(null, work, name, 64L << 20);
        t.start();
        return t;
    }
}
