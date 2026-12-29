import Capacitor
import UIKit

/**
 * The native components of the iOS app (the same plugin as the Android app, its UIKit side):
 *   - the navigation: a real UITabBar laid over the page. Built with the iOS 26 SDK, iOS 26 draws
 *     it in Liquid Glass (the floating capsule, its lens that follows the finger, its glass that
 *     takes the colours of what scrolls under it); before iOS 26, the translucent bar of iOS;
 *   - confirmations (UIAlertController) and the menus of the page (action sheets);
 *   - short notifications: a capsule of glass at the top of the screen, read by VoiceOver.
 * The page keeps the rest (src/platforms/ios/native.ts). Events: `tab` ({ id, repeated }),
 * `size` ({ height, visible }: room taken by the bar at the bottom, CSS px).
 */
@objc(ThermoboxNativePlugin)
public class ThermoboxNativePlugin: CAPPlugin, CAPBridgedPlugin, UITabBarDelegate {
    public let identifier = "ThermoboxNativePlugin"
    public let jsName = "ThermoboxNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "configureBar", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "selectTab", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showBar", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "confirm", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "menu", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "snackbar", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "systemAccent", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "nearbyServers", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "serverCertificate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "trustCertificate", returnType: CAPPluginReturnPromise),
        // Android only: answered so that a shared call never fails
        CAPPluginMethod(name: "configureFab", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "expandFab", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "enableBack", returnType: CAPPluginReturnPromise)
    ]

    private var host: BarHost?
    private var tabBar: UITabBar?
    private var ids: [String] = []
    /** What the items were made from: they are made again only when it changes. */
    private var itemsKey = ""
    private var visible = false
    private var lastHeight: CGFloat = -1
    private let selection = UISelectionFeedbackGenerator()

    override public func load() {
        // The page draws under the bars and handles its own back swipe (back-gesture.ts)
        DispatchQueue.main.async {
            self.bridge?.webView?.scrollView.contentInsetAdjustmentBehavior = .never
            self.bridge?.webView?.allowsBackForwardNavigationGestures = false
        }
    }

    // MARK: - Servers

    private let certificates = ServerCertificates()

    /** The servers of the local network: { servers: ["192.168.1.20:8080"] }; search: every address is tried. */
    @objc func nearbyServers(_ call: CAPPluginCall) {
        let done: (Set<String>) -> Void = { call.resolve(["servers": $0.sorted()]) }
        if call.getBool("search") ?? false {
            NearbyServers.search(done)
        } else {
            NearbyServers.announced(done)
        }
    }

    /** The certificate of { host, port }: { accepted, fingerprint, previous }. */
    @objc func serverCertificate(_ call: CAPPluginCall) {
        let host = call.getString("host") ?? ""
        certificates.look(host: host, port: call.getInt("port") ?? 443) { accepted, fingerprint in
            guard let fingerprint = fingerprint else {
                call.reject("No certificate")
                return
            }
            let before = self.certificates.trusted(host)
            var r: [String: Any] = ["accepted": accepted || fingerprint == before, "fingerprint": fingerprint]
            if let before = before { r["previous"] = before }
            call.resolve(r)
        }
    }

    /** The user compared the fingerprint and trusts it. */
    @objc func trustCertificate(_ call: CAPPluginCall) {
        certificates.trust(call.getString("host") ?? "", call.getString("fingerprint") ?? "")
        call.resolve()
    }

    /** The page's calls and images: a certificate iOS refuses passes if it is the trusted one. */
    override public func handleWKWebViewURLAuthenticationChallenge(
        _ challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) -> Bool {
        guard let trust = certificates.accepted(challenge) else { return false }
        completionHandler(.useCredential, URLCredential(trust: trust))
        return true
    }

    // MARK: - Tab bar

    @objc func configureBar(_ call: CAPPluginCall) {
        let tabs = (call.options["tabs"] as? [[String: Any]]) ?? []
        let active = call.getString("active")
        let wanted = call.getBool("visible") ?? true
        let dark = call.getBool("dark") ?? false
        let colors = call.getObject("colors") ?? [:]
        // iPad, phone held sideways: the page draws its own sidebar, as iPadOS does
        let mode = call.getString("mode") ?? "bottom"
        DispatchQueue.main.async {
            guard let bar = self.ensureBar() else {
                call.reject("No view controller")
                return
            }
            self.setItems(tabs, on: bar)
            self.select(active, on: bar)
            bar.overrideUserInterfaceStyle = dark ? .dark : .light
            if let accent = Self.color(colors["active"] as? String) { bar.tintColor = accent }
            if let normal = Self.color(colors["normal"] as? String) { bar.unselectedItemTintColor = normal }
            self.style(bar, colors: colors)
            self.setVisible(wanted && mode == "bottom", animated: true)
            call.resolve(["height": self.height()])
        }
    }

    @objc func selectTab(_ call: CAPPluginCall) {
        let id = call.getString("id")
        DispatchQueue.main.async {
            if let bar = self.tabBar { self.select(id, on: bar) }
            call.resolve()
        }
    }

    @objc func showBar(_ call: CAPPluginCall) {
        let wanted = call.getBool("visible") ?? true
        DispatchQueue.main.async {
            self.setVisible(wanted && !self.ids.isEmpty, animated: true)
            call.resolve(["height": self.height()])
        }
    }

    public func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        let i = item.tag
        guard i >= 0, i < ids.count else { return }
        let repeated = lastSelected == i
        lastSelected = i
        selection.selectionChanged()
        notifyListeners("tab", data: ["id": ids[i], "repeated": repeated])
    }
    private var lastSelected = -1

    /** The tab of the page shown (none: a page outside the bar). */
    private func select(_ id: String?, on bar: UITabBar) {
        let i = id.flatMap { ids.firstIndex(of: $0) } ?? -1
        lastSelected = i
        bar.selectedItem = i >= 0 ? bar.items?[i] : nil
    }

    private func ensureBar() -> UITabBar? {
        if let bar = tabBar { return bar }
        guard let view = bridge?.viewController?.view else { return nil }
        let host = BarHost(frame: view.bounds)
        host.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        host.onLayout = { [weak self] in self?.reportSize() }
        let bar = UITabBar()
        bar.delegate = self
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.itemPositioning = .centered
        host.addSubview(bar)
        // Edge to edge at the bottom: iOS makes it as tall as the home indicator needs, and on
        // iOS 26 draws its floating capsule of glass inside
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo: host.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: host.trailingAnchor),
            bar.bottomAnchor.constraint(equalTo: host.bottomAnchor)
        ])
        host.bar = bar
        view.addSubview(host)
        self.host = host
        self.tabBar = bar
        bar.isHidden = true
        return bar
    }

    private func setItems(_ tabs: [[String: Any]], on bar: UITabBar) {
        let key = tabs.map { "\($0["id"] ?? "")|\($0["label"] ?? "")|\($0["icon"] ?? "")|\($0["badge"] ?? false)" }.joined(separator: ";")
        guard key != itemsKey else { return }
        itemsKey = key
        ids = tabs.map { ($0["id"] as? String) ?? "" }
        let items = tabs.enumerated().map { i, t -> UITabBarItem in
            let icon = Self.symbol((t["icon"] as? String) ?? "")
            let item = UITabBarItem(title: t["label"] as? String, image: UIImage(systemName: icon), selectedImage: UIImage(systemName: icon + ".fill") ?? UIImage(systemName: icon))
            item.tag = i
            item.accessibilityIdentifier = ids[i]
            // A dot, as the badges of the page (an update to install)
            if (t["badge"] as? Bool) == true {
                item.badgeValue = ""
            }
            return item
        }
        bar.setItems(items, animated: false)
    }

    /** Before iOS 26: the translucent material of the system. iOS 26: Liquid Glass, left alone. */
    private func style(_ bar: UITabBar, colors: [String: Any]) {
        let badge = Self.color(colors["badge"] as? String)
        if #available(iOS 26.0, *) {
            bar.items?.forEach { $0.badgeColor = badge }
            return
        }
        let appearance = UITabBarAppearance()
        appearance.configureWithDefaultBackground()
        for layout in [appearance.stackedLayoutAppearance, appearance.inlineLayoutAppearance, appearance.compactInlineLayoutAppearance] {
            layout.normal.badgeBackgroundColor = badge
        }
        bar.standardAppearance = appearance
        bar.scrollEdgeAppearance = appearance
    }

    private func setVisible(_ show: Bool, animated: Bool) {
        guard let bar = tabBar, let host = host else { return }
        host.superview?.bringSubviewToFront(host)
        guard show != visible || bar.isHidden == show else {
            reportSize()
            return
        }
        visible = show
        let height = max(bar.bounds.height, 80)
        if show {
            bar.isHidden = false
            if animated {
                bar.transform = CGAffineTransform(translationX: 0, y: height)
                UIView.animate(withDuration: 0.45, delay: 0, usingSpringWithDamping: 0.86, initialSpringVelocity: 0, options: [.allowUserInteraction]) {
                    bar.transform = .identity
                }
            }
        } else if animated {
            UIView.animate(withDuration: 0.25, delay: 0, options: [.curveEaseIn]) {
                bar.transform = CGAffineTransform(translationX: 0, y: height)
            } completion: { _ in
                if !self.visible { bar.isHidden = true }
                bar.transform = .identity
            }
        } else {
            bar.isHidden = true
        }
        reportSize()
    }

    /** Room taken by the bar from the bottom of the screen, in points (CSS px). */
    private func height() -> CGFloat {
        guard visible, let bar = tabBar, let host = host else { return 0 }
        host.layoutIfNeeded()
        return max(0, host.bounds.height - bar.frame.minY)
    }

    private func reportSize() {
        let h = height()
        guard h != lastHeight else { return }
        lastHeight = h
        notifyListeners("size", data: ["height": h, "visible": visible])
    }

    // MARK: - Alerts and action sheets

    @objc func confirm(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? ""
        let message = call.getString("message") ?? ""
        let confirm = call.getString("confirm") ?? "OK"
        let cancel = call.getString("cancel") ?? "Annuler"
        let danger = call.getBool("danger") ?? false
        DispatchQueue.main.async {
            guard let vc = self.presenter() else { return call.resolve(["value": false]) }
            let alert = UIAlertController(title: title, message: message.isEmpty ? nil : message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: cancel, style: .cancel) { _ in call.resolve(["value": false]) })
            let ok = UIAlertAction(title: confirm, style: danger ? .destructive : .default) { _ in call.resolve(["value": true]) }
            alert.addAction(ok)
            alert.preferredAction = danger ? nil : ok
            vc.present(alert, animated: true)
        }
    }

    @objc func menu(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? ""
        let subtitle = call.getString("subtitle") ?? ""
        let options = (call.options["options"] as? [[String: Any]]) ?? []
        let cancel = call.getString("cancel") ?? "Annuler"
        DispatchQueue.main.async {
            guard let vc = self.presenter() else { return call.resolve(["id": NSNull()]) }
            let sheet = UIAlertController(title: title.isEmpty ? nil : title, message: subtitle.isEmpty ? nil : subtitle, preferredStyle: .actionSheet)
            for o in options {
                let id = (o["id"] as? String) ?? ""
                var label = (o["label"] as? String) ?? ""
                // The current choice of a list, as the menus of iOS mark it
                if (o["checked"] as? Bool) == true { label = "✓ " + label }
                let danger = (o["danger"] as? Bool) == true
                sheet.addAction(UIAlertAction(title: label, style: danger ? .destructive : .default) { _ in call.resolve(["id": id]) })
            }
            sheet.addAction(UIAlertAction(title: cancel, style: .cancel) { _ in call.resolve(["id": NSNull()]) })
            // iPad: a popover, from the bottom of the screen where the finger was
            if let pop = sheet.popoverPresentationController {
                pop.sourceView = vc.view
                pop.sourceRect = CGRect(x: vc.view.bounds.midX, y: vc.view.bounds.maxY - 40, width: 1, height: 1)
                pop.permittedArrowDirections = []
            }
            vc.present(sheet, animated: true)
        }
    }

    private func presenter() -> UIViewController? {
        var vc = bridge?.viewController
        while let shown = vc?.presentedViewController { vc = shown }
        return vc
    }

    // MARK: - Short notifications

    @objc func snackbar(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        let long = call.getBool("long") ?? false
        DispatchQueue.main.async {
            self.toast(text, seconds: long ? 4.5 : 2.6)
            call.resolve()
        }
    }

    private weak var shownToast: UIView?

    /** A capsule of glass under the status bar, as the notices of the system. */
    private func toast(_ text: String, seconds: TimeInterval) {
        guard let view = bridge?.viewController?.view, !text.isEmpty else { return }
        shownToast?.removeFromSuperview()
        let effect: UIVisualEffect
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            effect = UIGlassEffect()
        } else {
            effect = UIBlurEffect(style: .systemThickMaterial)
        }
        #else
        effect = UIBlurEffect(style: .systemThickMaterial)
        #endif
        let capsule = UIVisualEffectView(effect: effect)
        capsule.translatesAutoresizingMaskIntoConstraints = false
        capsule.clipsToBounds = true
        capsule.layer.cornerCurve = .continuous
        let label = UILabel()
        label.text = text
        label.numberOfLines = 3
        label.textAlignment = .center
        label.font = UIFont.preferredFont(forTextStyle: .subheadline)
        label.adjustsFontForContentSizeCategory = true
        label.translatesAutoresizingMaskIntoConstraints = false
        capsule.contentView.addSubview(label)
        view.addSubview(capsule)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: capsule.contentView.leadingAnchor, constant: 20),
            label.trailingAnchor.constraint(equalTo: capsule.contentView.trailingAnchor, constant: -20),
            label.topAnchor.constraint(equalTo: capsule.contentView.topAnchor, constant: 12),
            label.bottomAnchor.constraint(equalTo: capsule.contentView.bottomAnchor, constant: -12),
            capsule.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            capsule.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
            capsule.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, constant: -32)
        ])
        view.layoutIfNeeded()
        capsule.layer.cornerRadius = min(capsule.bounds.height / 2, 24)
        capsule.alpha = 0
        capsule.transform = CGAffineTransform(translationX: 0, y: -24).scaledBy(x: 0.9, y: 0.9)
        shownToast = capsule
        UIView.animate(withDuration: 0.45, delay: 0, usingSpringWithDamping: 0.8, initialSpringVelocity: 0) {
            capsule.alpha = 1
            capsule.transform = .identity
        }
        UIAccessibility.post(notification: .announcement, argument: text)
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak capsule] in
            guard let capsule = capsule else { return }
            UIView.animate(withDuration: 0.3) {
                capsule.alpha = 0
                capsule.transform = CGAffineTransform(translationX: 0, y: -16)
            } completion: { _ in capsule.removeFromSuperview() }
        }
    }

    // MARK: - Android only

    /** iOS gives no accent colour to the apps. */
    @objc func systemAccent(_ call: CAPPluginCall) { call.resolve([:]) }
    @objc func configureFab(_ call: CAPPluginCall) { call.resolve() }
    @objc func expandFab(_ call: CAPPluginCall) { call.resolve() }
    @objc func enableBack(_ call: CAPPluginCall) { call.resolve() }

    // MARK: - Helpers

    /** The icons of the page (drawables of the Android side) as SF Symbols. */
    static func symbol(_ name: String) -> String {
        switch name {
        case "overview": return "square.grid.2x2"
        case "home": return "house"
        case "rooms": return "building.2"
        case "measurements": return "chart.xyaxis.line"
        case "manage": return "slider.horizontal.3"
        case "users": return "person.2"
        case "updates": return "arrow.down.circle"
        case "server": return "server.rack"
        case "more": return "ellipsis.circle"
        case "account": return "person.crop.circle"
        case "settings": return "gearshape"
        case "add": return "plus.circle"
        case "add_person": return "person.badge.plus"
        case "view": return "eye"
        case "open": return "arrow.up.forward.square"
        case "edit": return "pencil"
        case "detach": return "link"
        case "delete": return "trash"
        case "key": return "key"
        case "move": return "arrow.right.circle"
        case "star": return "star"
        default: return "circle"
        }
    }

    /** #RRGGBB or #AARRGGBB (the Android form the page sends). */
    static func color(_ hex: String?) -> UIColor? {
        guard var s = hex?.trimmingCharacters(in: .whitespaces), s.hasPrefix("#") else { return nil }
        s.removeFirst()
        guard let v = UInt64(s, radix: 16) else { return nil }
        let a, r, g, b: CGFloat
        switch s.count {
        case 6:
            (a, r, g, b) = (1, CGFloat((v >> 16) & 255) / 255, CGFloat((v >> 8) & 255) / 255, CGFloat(v & 255) / 255)
        case 8:
            (a, r, g, b) = (CGFloat((v >> 24) & 255) / 255, CGFloat((v >> 16) & 255) / 255, CGFloat((v >> 8) & 255) / 255, CGFloat(v & 255) / 255)
        default:
            return nil
        }
        return UIColor(red: r, green: g, blue: b, alpha: a)
    }
}

/** Covers the page without taking its touches: only the tab bar takes those. */
final class BarHost: UIView {
    weak var bar: UITabBar?
    var onLayout: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard let bar = bar, !bar.isHidden, bar.alpha > 0 else { return nil }
        let inBar = convert(point, to: bar)
        return bar.point(inside: inBar, with: event) ? bar.hitTest(inBar, with: event) : nil
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        onLayout?()
    }
}
