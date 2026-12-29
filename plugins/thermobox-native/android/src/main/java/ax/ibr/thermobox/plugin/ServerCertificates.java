package ax.ibr.thermobox.plugin;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.net.http.SslCertificate;
import android.net.http.SslError;
import android.os.Bundle;
import android.webkit.SslErrorHandler;
import android.webkit.WebView;

import androidx.annotation.Nullable;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.util.Locale;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSession;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * The servers whose certificate Android does not know (the one a ThermoBox server makes itself):
 * the user compares its SHA-256 fingerprint with the one the server shows, and trusts it; from
 * then on that certificate, and only it, is accepted for that host. Kept on the device.
 */
final class ServerCertificates {
    private final SharedPreferences pins;

    ServerCertificates(Context context) {
        pins = context.getSharedPreferences("thermobox-certificates", Context.MODE_PRIVATE);
    }

    void trust(String host, String fingerprint) {
        pins.edit().putString(host.toLowerCase(Locale.ROOT), fingerprint).apply();
    }

    @Nullable
    String trusted(String host) {
        return pins.getString(host.toLowerCase(Locale.ROOT), null);
    }

    static String fingerprint(byte[] der) throws Exception {
        StringBuilder s = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(der)) {
            if (s.length() > 0) s.append(':');
            s.append(String.format(Locale.ROOT, "%02X", b));
        }
        return s.toString();
    }

    /** What a server presents, and whether Android accepts it. */
    static final class Seen {
        boolean accepted;
        @Nullable String fingerprint;
    }

    /** Asks the server for its certificate; nothing is sent to it. Not on the main thread. */
    static Seen look(String host, int port) throws Exception {
        Seen seen = new Seen();
        try (SSLSocket s = connect((SSLSocketFactory) SSLSocketFactory.getDefault(), host, port)) {
            s.startHandshake();
            SSLSession session = s.getSession();
            seen.accepted = HttpsURLConnection.getDefaultHostnameVerifier().verify(host, session);
            seen.fingerprint = fingerprint(session.getPeerCertificates()[0].getEncoded());
            return seen;
        } catch (javax.net.ssl.SSLException e) {
            // Not known to Android: looked at once more, only to read it
        }
        SSLContext any = SSLContext.getInstance("TLS");
        any.init(null, new TrustManager[] {new ReadOnly()}, new SecureRandom());
        try (SSLSocket s = connect(any.getSocketFactory(), host, port)) {
            s.startHandshake();
            seen.fingerprint = fingerprint(s.getSession().getPeerCertificates()[0].getEncoded());
        }
        return seen;
    }

    private static SSLSocket connect(SSLSocketFactory factory, String host, int port) throws Exception {
        Socket plain = new Socket();
        plain.connect(new InetSocketAddress(host, port), 6000);
        plain.setSoTimeout(6000);
        return (SSLSocket) factory.createSocket(plain, host, port, true);
    }

    /** Lets the certificate be read, whatever it is: the connection is closed right after. */
    @SuppressLint("CustomX509TrustManager")
    private static final class ReadOnly implements X509TrustManager {
        @Override
        public void checkClientTrusted(X509Certificate[] chain, String type) {}

        @SuppressLint("TrustAllX509TrustManager")
        @Override
        public void checkServerTrusted(X509Certificate[] chain, String type) {}

        @Override
        public X509Certificate[] getAcceptedIssuers() {
            return new X509Certificate[0];
        }
    }

    /** The page's calls and images: a certificate Android refuses passes if it is the trusted one. */
    static final class Client extends BridgeWebViewClient {
        private final ServerCertificates certificates;

        Client(Bridge bridge, ServerCertificates certificates) {
            super(bridge);
            this.certificates = certificates;
        }

        @Override
        @SuppressLint("WebViewClientOnReceivedSslError")
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            try {
                String host = Uri.parse(error.getUrl()).getHost();
                byte[] der = encoded(error.getCertificate());
                if (host != null && der != null && fingerprint(der).equals(certificates.trusted(host))) {
                    handler.proceed();
                    return;
                }
            } catch (Exception e) {
                // Unreadable: refused
            }
            handler.cancel();
        }

        /** Its bytes; SslCertificate only gives the certificate itself since Android 10. */
        @Nullable
        private static byte[] encoded(SslCertificate c) {
            Bundle b = SslCertificate.saveState(c);
            return b == null ? null : b.getByteArray("x509-certificate");
        }
    }
}
