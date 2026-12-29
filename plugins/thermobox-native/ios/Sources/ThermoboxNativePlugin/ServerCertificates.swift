import CryptoKit
import Foundation

/**
 * The servers whose certificate iOS does not know (the one a ThermoBox server makes itself): the
 * user compares its SHA-256 fingerprint with the one the server shows, and trusts it; from then on
 * that certificate, and only it, is accepted for that host. Kept on the device.
 */
final class ServerCertificates {
    private static let key = "thermobox-certificates"

    private var pins: [String: String] {
        (UserDefaults.standard.dictionary(forKey: Self.key) as? [String: String]) ?? [:]
    }

    func trusted(_ host: String) -> String? {
        pins[host.lowercased()]
    }

    func trust(_ host: String, _ fingerprint: String) {
        var p = pins
        p[host.lowercased()] = fingerprint
        UserDefaults.standard.set(p, forKey: Self.key)
    }

    /** The trust to use for [challenge]: iOS refuses the certificate, but it is the one trusted for this host. */
    func accepted(_ challenge: URLAuthenticationChallenge) -> SecTrust? {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let trust = space.serverTrust,
              let pin = trusted(space.host),
              Self.fingerprint(trust) == pin else { return nil }
        return trust
    }

    static func fingerprint(_ trust: SecTrust) -> String? {
        guard let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate], let leaf = chain.first else { return nil }
        return SHA256.hash(data: SecCertificateCopyData(leaf) as Data).map { String(format: "%02X", $0) }.joined(separator: ":")
    }

    /** Asks the server for its certificate; the connection stops there, nothing is sent. */
    func look(host: String, port: Int, _ done: @escaping (_ accepted: Bool, _ fingerprint: String?) -> Void) {
        var address = URLComponents()
        address.scheme = "https"
        address.host = host
        address.port = port
        address.path = "/"
        guard let url = address.url else {
            done(false, nil)
            return
        }
        let reader = Reader()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 8
        let session = URLSession(configuration: configuration, delegate: reader, delegateQueue: nil)
        session.dataTask(with: url) { _, _, _ in
            done(reader.accepted, reader.fingerprint)
            session.finishTasksAndInvalidate()
        }.resume()
    }

    private final class Reader: NSObject, URLSessionDelegate {
        var accepted = false
        var fingerprint: String?

        func urlSession(
            _ session: URLSession,
            didReceive challenge: URLAuthenticationChallenge,
            completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
        ) {
            if let trust = challenge.protectionSpace.serverTrust {
                fingerprint = ServerCertificates.fingerprint(trust)
                accepted = SecTrustEvaluateWithError(trust, nil)
            }
            completionHandler(.cancelAuthenticationChallenge, nil)
        }
    }
}
