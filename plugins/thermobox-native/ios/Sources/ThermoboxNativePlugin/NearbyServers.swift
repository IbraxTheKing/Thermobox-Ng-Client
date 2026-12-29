import Foundation
import Network

/**
 * The ThermoBox servers of the local network, as « address:port »; the page asks each who it is.
 *   - announced: those that announce themselves (Bonjour, service _thermobox._tcp, declared in
 *     Info.plist: NSBonjourServices);
 *   - search: when the user asks for it, port 8080 of the addresses next to this device's (a server
 *     in Docker does not announce itself).
 */
enum NearbyServers {
    static func announced(_ done: @escaping (Set<String>) -> Void) {
        DispatchQueue.main.async {
            let b = Browser(done)
            browsers.insert(b)
            b.start()
        }
    }

    /** Kept while they work: nothing else holds them. Main queue only. */
    private static var browsers = Set<Browser>()

    private final class Browser: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
        private let browser = NetServiceBrowser()
        private var services: [NetService] = []
        private var found = Set<String>()
        private let done: (Set<String>) -> Void

        init(_ done: @escaping (Set<String>) -> Void) {
            self.done = done
        }

        func start() {
            browser.delegate = self
            browser.searchForServices(ofType: "_thermobox._tcp.", inDomain: "local.")
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                self.browser.stop()
                self.services.forEach { $0.stop() }
                self.done(self.found)
                NearbyServers.browsers.remove(self)
            }
        }

        func netServiceBrowser(_ browser: NetServiceBrowser, didFind service: NetService, moreComing: Bool) {
            services.append(service)
            service.delegate = self
            service.resolve(withTimeout: 2)
        }

        func netServiceDidResolveAddress(_ sender: NetService) {
            for data in sender.addresses ?? [] {
                if let ip = NearbyServers.ipv4(data) { found.insert("\(ip):\(sender.port)") }
            }
        }
    }

    /** « 192.168.1.20 » for a sockaddr_in; nil for another family, or a link-local address. */
    fileprivate static func ipv4(_ data: Data) -> String? {
        data.withUnsafeBytes { raw -> String? in
            guard raw.count >= MemoryLayout<sockaddr_in>.size, let base = raw.baseAddress else { return nil }
            var a = base.loadUnaligned(as: sockaddr_in.self)
            guard a.sin_family == sa_family_t(AF_INET) else { return nil }
            var text = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
            guard inet_ntop(AF_INET, &a.sin_addr, &text, socklen_t(INET_ADDRSTRLEN)) != nil else { return nil }
            let ip = String(cString: text)
            return ip.hasPrefix("169.254.") ? nil : ip
        }
    }

    // MARK: - Search

    static func search(_ done: @escaping (Set<String>) -> Void) {
        let queue = DispatchQueue(label: "nearby-servers")
        queue.async {
            var found = Set<String>()
            var connections: [NWConnection] = []
            for prefix in networks() {
                for n in 1...254 {
                    let ip = "\(prefix).\(n)"
                    let c = NWConnection(host: NWEndpoint.Host(ip), port: 8080, using: .tcp)
                    c.stateUpdateHandler = { state in
                        if case .ready = state {
                            found.insert("\(ip):8080")
                            c.cancel()
                        }
                    }
                    connections.append(c)
                    c.start(queue: queue)
                }
            }
            queue.asyncAfter(deadline: .now() + 4) {
                connections.forEach { $0.stateUpdateHandler = nil; $0.cancel() }
                done(found)
            }
        }
    }

    /** « 192.168.1 » for the Wi-Fi (and the cable) of this device, private networks only. */
    private static func networks() -> Set<String> {
        var out = Set<String>()
        var list: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0 else { return out }
        defer { freeifaddrs(list) }
        var next = list
        while let i = next {
            next = i.pointee.ifa_next
            guard let a = i.pointee.ifa_addr, a.pointee.sa_family == sa_family_t(AF_INET), String(cString: i.pointee.ifa_name).hasPrefix("en") else { continue }
            guard let ip = ipv4(Data(bytes: a, count: MemoryLayout<sockaddr_in>.size)) else { continue }
            let p = ip.split(separator: ".").compactMap { Int($0) }
            guard p.count == 4, p[0] == 10 || (p[0] == 192 && p[1] == 168) || (p[0] == 172 && (16...31).contains(p[1])) else { continue }
            out.insert("\(p[0]).\(p[1]).\(p[2])")
        }
        return out
    }
}
