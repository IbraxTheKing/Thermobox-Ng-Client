package ax.ibr.thermobox.plugin;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.SocketException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * The ThermoBox servers of the local network, as « address:port »; the page asks each who it is.
 * <ul>
 *   <li>{@link #announced}: those that announce themselves (mDNS, service _thermobox._tcp). Asked
 *   from an ordinary port, each answers directly: nothing to listen to, no multicast lock;</li>
 *   <li>{@link #search}: when the user asks for it, port 8080 of the addresses next to this
 *   device's (a server in Docker is not heard).</li>
 * </ul>
 * Both take a moment: never on the main thread.
 */
final class NearbyServers {
    private static final int PORT = 8080;
    private static final String[] SERVICE = {"_thermobox", "_tcp", "local"};

    private NearbyServers() {}

    static Set<String> announced(int waitMs) {
        Set<String> found = Collections.synchronizedSet(new TreeSet<>());
        List<Thread> threads = new ArrayList<>();
        for (Inet4Address a : addresses()) {
            Thread t = new Thread(() -> ask(a, waitMs, found));
            t.start();
            threads.add(t);
        }
        for (Thread t : threads) {
            try {
                t.join(waitMs + 500L);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        return new TreeSet<>(found);
    }

    private static void ask(Inet4Address from, int waitMs, Set<String> found) {
        try (DatagramSocket socket = new DatagramSocket(new InetSocketAddress(from, 0))) {
            byte[] q = question();
            DatagramPacket question = new DatagramPacket(q, q.length, InetAddress.getByAddress(new byte[] {(byte) 224, 0, 0, (byte) 251}), 5353);
            long end = System.currentTimeMillis() + waitMs;
            // Asked twice: a packet is easily lost over Wi-Fi
            for (int round = 0; round < 2; round++) {
                socket.send(question);
                long until = round == 0 ? end - waitMs / 2 : end;
                while (true) {
                    long left = until - System.currentTimeMillis();
                    if (left <= 0) break;
                    socket.setSoTimeout((int) left);
                    DatagramPacket p = new DatagramPacket(new byte[9000], 9000);
                    try {
                        socket.receive(p);
                    } catch (java.net.SocketTimeoutException e) {
                        break;
                    }
                    int port = port(p.getData(), p.getLength());
                    if (port > 0) found.add(p.getAddress().getHostAddress() + ":" + port);
                }
            }
        } catch (IOException e) {
            // No network on this card
        }
    }

    static Set<String> search() {
        Set<String> found = Collections.synchronizedSet(new TreeSet<>());
        ExecutorService pool = Executors.newFixedThreadPool(48);
        for (Inet4Address a : addresses()) {
            // A private network only: never addresses of the Internet
            if (!a.isSiteLocalAddress()) continue;
            byte[] b = a.getAddress();
            for (int n = 1; n < 255; n++) {
                byte[] host = {b[0], b[1], b[2], (byte) n};
                pool.execute(() -> {
                    try (Socket s = new Socket()) {
                        InetAddress to = InetAddress.getByAddress(host);
                        s.connect(new InetSocketAddress(to, PORT), 600);
                        found.add(to.getHostAddress() + ":" + PORT);
                    } catch (IOException e) {
                        // Nobody there
                    }
                });
            }
        }
        pool.shutdown();
        try {
            pool.awaitTermination(15, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        pool.shutdownNow();
        return new TreeSet<>(found);
    }

    private static List<Inet4Address> addresses() {
        List<Inet4Address> l = new ArrayList<>();
        try {
            for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!n.isUp() || n.isLoopback() || n.isPointToPoint()) continue;
                for (InetAddress a : Collections.list(n.getInetAddresses())) {
                    if (a instanceof Inet4Address && !a.isLinkLocalAddress()) l.add((Inet4Address) a);
                }
            }
        } catch (SocketException e) {
            // No network
        }
        return l;
    }

    // ------------------------------------------------------------------ DNS

    static byte[] question() {
        ByteArrayOutputStream q = new ByteArrayOutputStream();
        q.write(new byte[] {0x54, 0x42, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0}, 0, 12);
        for (String l : SERVICE) {
            q.write(l.length());
            q.write(l.getBytes(StandardCharsets.US_ASCII), 0, l.length());
        }
        q.write(new byte[] {0, 0, 12, 0, 1}, 0, 5);
        return q.toByteArray();
    }

    /** The port of the SRV record of an answer about ThermoBox, 0 without one. */
    static int port(byte[] p, int length) {
        try {
            if (length < 12 || (u16(p, 2) & 0x8000) == 0) return 0;
            int questions = u16(p, 4), records = u16(p, 6) + u16(p, 8) + u16(p, 10);
            int at = 12;
            for (int i = 0; i < questions; i++) at = name(p, at, null) + 4;
            for (int i = 0; i < records && at < length; i++) {
                List<String> labels = new ArrayList<>();
                int next = name(p, at, labels);
                if (u16(p, next) == 33 && labels.size() == 4 && SERVICE[0].equalsIgnoreCase(labels.get(1)) && SERVICE[1].equalsIgnoreCase(labels.get(2))) {
                    return next + 16 <= length ? u16(p, next + 14) : 0;
                }
                at = next + 10 + u16(p, next + 8);
            }
        } catch (IndexOutOfBoundsException | IllegalArgumentException e) {
            // Not an answer
        }
        return 0;
    }

    private static int u16(byte[] p, int i) {
        return (p[i] & 0xFF) << 8 | p[i + 1] & 0xFF;
    }

    /** Reads the name at [i] into [labels]; where what follows it begins. */
    private static int name(byte[] p, int i, List<String> labels) {
        int end = -1, jumps = 0;
        while (true) {
            int n = p[i] & 0xFF;
            if (n == 0) return end < 0 ? i + 1 : end;
            if (n >= 0xC0) {
                if (++jumps > 20) throw new IllegalArgumentException("Loop");
                if (end < 0) end = i + 2;
                i = (n & 0x3F) << 8 | p[i + 1] & 0xFF;
            } else {
                if (n > 63) throw new IllegalArgumentException("Bad label");
                if (labels != null) labels.add(new String(p, i + 1, n, StandardCharsets.UTF_8));
                i += n + 1;
            }
        }
    }
}
