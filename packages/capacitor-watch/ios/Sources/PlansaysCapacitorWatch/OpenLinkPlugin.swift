import Capacitor
import UIKit

@objc(OpenLinkPlugin)
public class OpenLinkPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OpenLinkPlugin"
    public let jsName = "OpenLink"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise)
    ]

    var openURL: (URL, @escaping (Bool) -> Void) -> Void = { url, completion in
        UIApplication.shared.open(url, completionHandler: completion)
    }

    @objc func open(_ call: CAPPluginCall) {
        guard let url = call.getString("url").flatMap(URL.init(string:)),
              let scheme = url.scheme?.lowercased(), ["opengym", "https"].contains(scheme)
        else { return call.reject("url must be an opengym or https link", "invalidLink") }
        DispatchQueue.main.async {
            self.openURL(url) { call.resolve(["opened": $0]) }
        }
    }
}
