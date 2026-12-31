import Capacitor
import XCTest
@testable import PlansaysCapacitorWatch

final class OpenLinkPluginTests: XCTestCase {
    func testOpensOpenGymAndWebLinks() throws {
        for url in ["opengym://home", "opengym://r#1.d.fY2x-CsI_wF", "https://opengym.ch", "HTTPS://opengym.ch"] {
            let answer = try open(["url": url], systemOpens: true)
            XCTAssertEqual(answer.opened, true, url)
            XCTAssertEqual(answer.asked, [url])
        }
    }

    func testSaysWhenTheSystemCannotOpenTheLink() throws {
        let answer = try open(["url": "opengym://home"], systemOpens: false)
        XCTAssertEqual(answer.opened, false)
        XCTAssertNil(answer.code)
    }

    func testRefusesAnyOtherLinkWithoutOpeningIt() throws {
        let refused: [[String: Any]] = [
            ["url": "tel:1"], ["url": "javascript:x"], ["url": "http://opengym.ch"], ["url": "opengym.ch"],
            ["url": ""], ["url": 1], [:]
        ]
        for options in refused {
            let answer = try open(options, systemOpens: true)
            XCTAssertEqual(answer.code, "invalidLink", "\(options)")
            XCTAssertNil(answer.opened)
            XCTAssertEqual(answer.asked, [])
        }
    }

    private struct Answer {
        var opened: Bool?
        var code: String?
        var asked: [String] = []
    }

    private func open(_ options: [String: Any], systemOpens: Bool) throws -> Answer {
        let plugin = OpenLinkPlugin()
        XCTAssertTrue(plugin.pluginMethods.contains { $0.name == "open" })
        var answer = Answer()
        plugin.openURL = { url, completion in
            answer.asked.append(url.absoluteString)
            completion(systemOpens)
        }
        let answered = expectation(description: "open answered")
        let call = try XCTUnwrap(CAPPluginCall(
            callbackId: "open", methodName: "open", options: options,
            success: { result, _ in
                answer.opened = result?.data?["opened"] as? Bool
                answered.fulfill()
            },
            error: { answer.code = $0?.code; answered.fulfill() }))
        plugin.open(call)
        wait(for: [answered], timeout: 5)
        return answer
    }
}
