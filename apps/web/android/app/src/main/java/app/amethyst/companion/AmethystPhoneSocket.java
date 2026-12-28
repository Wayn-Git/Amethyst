package app.amethyst.companion;

import android.util.Base64;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.net.ssl.SSLSocketFactory;

/**
 * Lightweight zero-dependency RFC 6455 WebSocket client with TCP_NODELAY for <20ms LAN transport.
 */
public class AmethystPhoneSocket {

    public interface Listener {
        void onOpen();
        void onText(String text);
        void onBinary(byte[] data);
        void onClose(int code, String reason);
        void onError(Exception error);
    }

    private final URI uri;
    private final Map<String, String> headers;
    private final Listener listener;
    private final SecureRandom random = new SecureRandom();
    private final Object writeLock = new Object();
    private final AtomicBoolean open = new AtomicBoolean(false);
    private final AtomicBoolean closed = new AtomicBoolean(false);

    private Socket socket;
    private OutputStream out;
    private Thread readerThread;

    public AmethystPhoneSocket(String rawUrl, Map<String, String> headers, Listener listener) {
        this.uri = URI.create(rawUrl);
        this.headers = headers;
        this.listener = listener;
    }

    public boolean isOpen() {
        return open.get() && !closed.get();
    }

    public void connect() throws IOException {
        boolean tls = "wss".equalsIgnoreCase(uri.getScheme());
        String host = uri.getHost();
        int port = uri.getPort();
        if (port <= 0) port = tls ? 443 : 80;
        String path = uri.getRawPath();
        if (path == null || path.isEmpty()) path = "/";
        if (uri.getRawQuery() != null && !uri.getRawQuery().isEmpty()) {
            path += "?" + uri.getRawQuery();
        }

        Socket sock;
        if (tls) {
            sock = SSLSocketFactory.getDefault().createSocket();
        } else {
            sock = new Socket();
        }
        sock.connect(new InetSocketAddress(host, port), 5000);
        sock.setTcpNoDelay(true);
        sock.setKeepAlive(true);
        sock.setSoTimeout(20000);
        this.socket = sock;

        BufferedInputStream in = new BufferedInputStream(sock.getInputStream(), 16384);
        this.out = sock.getOutputStream();

        byte[] keyBytes = new byte[16];
        random.nextBytes(keyBytes);
        String wsKey = Base64.encodeToString(keyBytes, Base64.NO_WRAP);

        StringBuilder req = new StringBuilder();
        req.append("GET ").append(path).append(" HTTP/1.1\r\n");
        req.append("Host: ").append(host).append(":").append(port).append("\r\n");
        req.append("Upgrade: websocket\r\n");
        req.append("Connection: Upgrade\r\n");
        req.append("Sec-WebSocket-Key: ").append(wsKey).append("\r\n");
        req.append("Sec-WebSocket-Version: 13\r\n");
        if (headers != null) {
            for (Map.Entry<String, String> entry : headers.entrySet()) {
                req.append(entry.getKey()).append(": ").append(entry.getValue()).append("\r\n");
            }
        }
        req.append("\r\n");

        out.write(req.toString().getBytes(StandardCharsets.US_ASCII));
        out.flush();

        String statusLine = readLine(in);
        if (statusLine == null || !statusLine.contains("101")) {
            closeQuietly();
            throw new IOException("WebSocket upgrade failed: " + statusLine);
        }
        String line;
        while ((line = readLine(in)) != null && !line.isEmpty()) {
            // Drain HTTP response headers.
        }

        open.set(true);
        listener.onOpen();

        readerThread = new Thread(() -> readLoop(in), "amethyst-ws-read");
        readerThread.setDaemon(true);
        readerThread.start();
    }

    public boolean sendText(String text) {
        if (!isOpen()) return false;
        byte[] payload = text.getBytes(StandardCharsets.UTF_8);
        return sendFrame(0x01, payload);
    }

    public boolean sendBinary(byte[] payload) {
        if (!isOpen() || payload == null) return false;
        return sendFrame(0x02, payload);
    }

    public void close() {
        if (closed.compareAndSet(false, true)) {
            open.set(false);
            try {
                sendFrame(0x08, new byte[0]);
            } catch (Exception ignored) {
                // Best effort close frame.
            }
            closeQuietly();
        }
    }

    private void readLoop(InputStream in) {
        int closeCode = 1000;
        String closeReason = "closed";
        try {
            ByteArrayOutputStream frag = new ByteArrayOutputStream();
            int fragOpcode = -1;
            while (!closed.get()) {
                int b0 = in.read();
                if (b0 < 0) break;
                int b1 = in.read();
                if (b1 < 0) break;

                boolean fin = (b0 & 0x80) != 0;
                int opcode = b0 & 0x0F;
                boolean masked = (b1 & 0x80) != 0;
                long len = b1 & 0x7F;
                if (len == 126) {
                    int hi = in.read();
                    int lo = in.read();
                    if (hi < 0 || lo < 0) break;
                    len = ((hi & 0xFF) << 8) | (lo & 0xFF);
                } else if (len == 127) {
                    byte[] ext = readExact(in, 8);
                    len = 0;
                    for (int i = 0; i < 8; i++) {
                        len = (len << 8) | (ext[i] & 0xFFL);
                    }
                }
                if (len > 16 * 1024 * 1024) {
                    throw new IOException("WebSocket frame too large: " + len);
                }
                byte[] maskKey = masked ? readExact(in, 4) : null;
                byte[] payload = readExact(in, (int) len);
                if (maskKey != null) {
                    for (int i = 0; i < payload.length; i++) {
                        payload[i] = (byte) (payload[i] ^ maskKey[i % 4]);
                    }
                }

                if (opcode == 0x08) {
                    if (payload.length >= 2) {
                        closeCode = ((payload[0] & 0xFF) << 8) | (payload[1] & 0xFF);
                        if (payload.length > 2) {
                            closeReason = new String(payload, 2, payload.length - 2, StandardCharsets.UTF_8);
                        }
                    }
                    break;
                } else if (opcode == 0x09) {
                    sendFrame(0x0A, payload);
                    continue;
                } else if (opcode == 0x0A) {
                    continue;
                } else if (opcode == 0x00) {
                    frag.write(payload);
                    if (fin) {
                        byte[] complete = frag.toByteArray();
                        frag.reset();
                        int op = fragOpcode;
                        fragOpcode = -1;
                        dispatchMessage(op, complete);
                    }
                } else {
                    if (fin) {
                        dispatchMessage(opcode, payload);
                    } else {
                        fragOpcode = opcode;
                        frag.reset();
                        frag.write(payload);
                    }
                }
            }
        } catch (Exception err) {
            if (!closed.get()) {
                listener.onError(err);
            }
        } finally {
            open.set(false);
            closed.set(true);
            closeQuietly();
            listener.onClose(closeCode, closeReason);
        }
    }

    private void dispatchMessage(int opcode, byte[] payload) {
        if (opcode == 0x01) {
            listener.onText(new String(payload, StandardCharsets.UTF_8));
        } else if (opcode == 0x02) {
            listener.onBinary(payload);
        }
    }

    private boolean sendFrame(int opcode, byte[] payload) {
        synchronized (writeLock) {
            try {
                if (out == null) return false;
                int len = payload.length;
                ByteArrayOutputStream frame = new ByteArrayOutputStream(len + 14);
                frame.write(0x80 | (opcode & 0x0F));
                if (len < 126) {
                    frame.write(0x80 | len);
                } else if (len <= 0xFFFF) {
                    frame.write(0x80 | 126);
                    frame.write((len >> 8) & 0xFF);
                    frame.write(len & 0xFF);
                } else {
                    frame.write(0x80 | 127);
                    for (int shift = 56; shift >= 0; shift -= 8) {
                        frame.write((int) (((long) len >> shift) & 0xFF));
                    }
                }
                byte[] mask = new byte[4];
                random.nextBytes(mask);
                frame.write(mask);
                for (int i = 0; i < len; i++) {
                    frame.write(payload[i] ^ mask[i % 4]);
                }
                out.write(frame.toByteArray());
                out.flush();
                return true;
            } catch (IOException err) {
                return false;
            }
        }
    }

    private static byte[] readExact(InputStream in, int len) throws IOException {
        byte[] buf = new byte[len];
        int offset = 0;
        while (offset < len) {
            int n = in.read(buf, offset, len - offset);
            if (n < 0) throw new EOFException("Unexpected EOF");
            offset += n;
        }
        return buf;
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream(128);
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') buf.write(b);
        }
        if (b == -1 && buf.size() == 0) return null;
        return buf.toString(StandardCharsets.US_ASCII.name());
    }

    private void closeQuietly() {
        try {
            if (socket != null) socket.close();
        } catch (Exception ignored) {
            // Already closed.
        }
    }
}

