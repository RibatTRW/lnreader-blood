package io.github.ribattrw.lnreaderblood.network;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.json.JSONException;
import org.json.JSONObject;

/** A four-byte length, that much JSON, then bytes. Blood's side is in rules/request.blood. */
final class Frame {
    final JSONObject head;
    final byte[] body;

    Frame(byte[] raw) throws JSONException {
        int length = ByteBuffer.wrap(raw).getInt();
        head = new JSONObject(new String(raw, 4, length, StandardCharsets.UTF_8));
        body = Arrays.copyOfRange(raw, 4 + length, raw.length);
    }

    static byte[] of(JSONObject head, byte[] body) {
        byte[] first = Calls.bytes(head.toString());
        return ByteBuffer.allocate(4 + first.length + body.length).putInt(first.length).put(first).put(body).array();
    }
}
