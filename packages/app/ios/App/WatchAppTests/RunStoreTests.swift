import Foundation
import TreadmillRun
import WatchRuns
import XCTest
@testable import WatchApp

@MainActor
final class RunStoreTests: XCTestCase {
    private let url = URL.temporaryDirectory.appending(path: "\(UUID()).json")
    private let defaults = UserDefaults(suiteName: "RunStoreTests")!
    private let noon = Calendar(identifier: .gregorian).date(from: .init(year: 2026, month: 12, day: 15, hour: 12))!

    override func setUp() async throws { defaults.removePersistentDomain(forName: "RunStoreTests") }
    override func tearDown() async throws { try? FileManager.default.removeItem(at: url) }

    // A new one is the app at its next launch
    private func store() -> RunStore { RunStore(url: url, defaults: defaults) }

    private func after(days: Double, hours: Double = 0) -> Date { noon.addingTimeInterval(days * 86_400 + hours * 3600) }

    private func today(_ page: RunStore.Page) -> String? { if case .runs(let run, _, _, _) = page { run?.id } else { nil } }
    private func later(_ page: RunStore.Page) -> [String]? {
        if case .runs(_, _, _, let later) = page { later.map(\.id) } else { nil }
    }
    private func alsoToday(_ page: RunStore.Page) -> [String]? {
        if case .runs(_, _, let runs, _) = page { runs.map(\.id) } else { nil }
    }
    private func isDoneToday(_ page: RunStore.Page) -> Bool? { if case .runs(_, let done, _, _) = page { done } else { nil } }

    func testShowsTodaysRunAndTheNextDays() throws {
        let store = store()
        store.receive(try message([("a", "2026-12-15"), ("b", "2026-12-17")], at: noon), at: noon)
        let page = store.page(at: noon)
        XCTAssertEqual(today(page), "a")
        XCTAssertEqual(later(page), ["b"])
        XCTAssertEqual(isDoneToday(page), false)
        XCTAssertEqual(later(self.store().page(at: noon)), ["b"])
    }

    func testMovesOnAfterMidnight() throws {
        let store = store()
        store.receive(try message([("a", "2026-12-15"), ("b", "2026-12-16"), ("c", "2026-12-18")], at: noon), at: noon)
        XCTAssertEqual(today(store.page(at: after(days: 0, hours: 11.9))), "a")
        let page = store.page(at: after(days: 0, hours: 12.1))
        XCTAssertEqual(today(page), "b")
        XCTAssertEqual(later(page), ["c"])
        XCTAssertNil(today(store.page(at: after(days: 2))))
    }

    func testAsksForThePhoneWithoutAListAndWithAnOldOne() throws {
        let store = store()
        guard case .openPhone = store.page(at: noon) else { return XCTFail("nothing was sent yet") }
        store.receive(try message([("a", "2026-12-15")], at: noon), at: noon)
        guard case .runs = store.page(at: after(days: 6.9)) else { return XCTFail("not old yet") }
        guard case .openPhone = store.page(at: after(days: 7)) else { return XCTFail("too old") }
    }

    func testDeletesAListAfterAWeek() throws {
        let store = store()
        store.receive(try message([("a", "2026-12-15")], at: noon), at: noon)
        store.choose(.treadmill, for: try XCTUnwrap(store.run("a")))
        store.markDone("a", at: noon)
        store.deleteOld(at: after(days: 6.9))
        XCTAssertNotNil(store.run("a"))
        XCTAssertTrue(FileManager.default.fileExists(atPath: url.path))
        store.deleteOld(at: after(days: 7))
        XCTAssertNil(store.run("a"))
        XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))
        XCTAssertNil(defaults.data(forKey: "choices"))
        // A run stays done for as long as the phone can still send it
        XCTAssertNotNil(defaults.data(forKey: "doneRuns"))
        store.deleteOld(at: after(days: 14))
        XCTAssertNil(defaults.data(forKey: "doneRuns"))
    }

    // The system hands over the last list at every launch
    func testDoesNotKeepAnOldListThatComesAgain() throws {
        let store = store()
        store.receive(try message([("a", "2026-12-15")], language: "hu", at: noon), at: after(days: 8))
        XCTAssertNil(store.run("a"))
        XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))
        XCTAssertEqual(store.words("today"), "Ma")
    }

    // The phone's data was deleted while this watch lay in a drawer
    func testAnOldEmptyListStillEmpties() throws {
        let store = store()
        var emptied = 0
        store.onEmptied = { emptied += 1 }
        store.receive(try message([("a", "2026-12-15")], at: noon), at: noon)
        store.markDone("a", at: noon)
        store.receive(try message([], at: noon), at: after(days: 8))
        XCTAssertEqual(emptied, 1)
        XCTAssertNil(store.run("a"))
        XCTAssertNil(defaults.data(forKey: "doneRuns"))
    }

    func testAsksToUpdateWhenTheListIsTooNew() throws {
        let store = store()
        store.receive(try message([("a", "2026-12-15")], at: noon), at: noon)
        store.receive(Data(#"{"version":2,"list":"new"}"#.utf8), at: noon)
        for store in [store, self.store()] {
            guard case .updateApp = store.page(at: after(days: 8)) else { return XCTFail("expected to be asked") }
            XCTAssertNil(store.run("a"))
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))
        store.receive(try message([("a", "2026-12-15")], at: noon), at: noon)
        XCTAssertEqual(today(store.page(at: noon)), "a")
        XCTAssertEqual(today(self.store().page(at: noon)), "a")
    }

    // The updated app is asked before the system hands it the list again
    func testDoesNotAskToUpdateAnyMoreAfterTheUpdate() throws {
        defaults.set(WatchRunList.version, forKey: "neededVersion")
        guard case .openPhone = store().page(at: noon) else { return XCTFail("this app can read the list") }
    }

    func testSaysWhatToDoWhenAppleAppDoesNotOpen() throws {
        let store = store()
        for (choice, isThere, advice) in [
            ("outdoor", true, "outdoor.there"), ("outdoor", false, "outdoor.notSent"), ("treadmill", false, "outdoor.notThere"),
        ] {
            store.receive(try message([("a", "2026-12-15")], choice: choice, inWorkoutApp: isThere, at: noon), at: noon)
            XCTAssertEqual(OutdoorStart.advice(try XCTUnwrap(store.run("a"))), advice)
            XCTAssertNotEqual(store.words(advice), advice)
        }
        // A phone that was not updated yet doesn't say
        let sent = try message([("a", "2026-12-15")], inWorkoutApp: false, at: noon)
        let older = String(decoding: sent, as: UTF8.self).replacingOccurrences(of: "isInWorkoutApp", with: "unknown")
        store.receive(Data(older.utf8), at: noon)
        XCTAssertEqual(OutdoorStart.advice(try XCTUnwrap(store.run("a"))), "outdoor.there")
    }

    func testAnEmptyListTakesTheRunsAway() throws {
        let store = store()
        store.receive(try message([("a", "2026-12-15")], at: noon), at: noon)
        store.markDone("a", at: noon)
        store.receive(try message([], at: noon), at: noon)
        guard case .empty = store.page(at: noon) else { return XCTFail("expected no runs") }
        store.receive(try message([("a", "2026-12-15")], at: noon), at: noon)
        XCTAssertEqual(today(store.page(at: noon)), "a")
    }

    // What the watch left for the phone goes with the runs
    func testSaysWhenThePhoneEmptiedTheList() throws {
        let store = store()
        var emptied = 0
        store.onEmptied = { emptied += 1 }
        store.receive(try message([("a", "2026-12-15")], at: noon), at: noon)
        store.receive(Data("{}".utf8), at: noon)
        XCTAssertEqual(emptied, 0)
        store.receive(try message([], at: noon), at: noon)
        XCTAssertEqual(emptied, 1)
    }

    // The phone empties the list when the runner deletes all data
    func testAnEmptyListTakesTheCopyOfAnUnreadableRunAway() throws {
        let file = RunFile(url: URL.temporaryDirectory.appending(path: "\(UUID()).json"))
        try Data("no run".utf8).write(to: file.url)
        try file.setAside()
        let store = RunStore(url: url, defaults: defaults, runFile: file)
        store.receive(try message([("a", "2026-12-15")], at: noon), at: noon)
        XCTAssertTrue(FileManager.default.fileExists(atPath: file.unreadable.path))
        store.receive(try message([], at: noon), at: noon)
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.unreadable.path))
    }

    func testKeepsTheChoiceOfEachRunUntilThePhoneChangesIt() throws {
        let store = store()
        store.receive(try message([("a", "2026-12-15"), ("b", "2026-12-17")], at: noon), at: noon)
        let (a, b) = (try XCTUnwrap(store.run("a")), try XCTUnwrap(store.run("b")))
        XCTAssertEqual(store.choice(for: a), .outdoor)
        store.choose(.treadmill, for: a)
        XCTAssertEqual(store.choice(for: a), .treadmill)
        XCTAssertEqual(store.choice(for: b), .outdoor)

        // The same again from the phone, and the app started anew
        let next = self.store()
        next.receive(try message([("a", "2026-12-15"), ("b", "2026-12-17")], at: noon), at: noon)
        XCTAssertEqual(next.choice(for: try XCTUnwrap(next.run("a"))), .treadmill)

        next.choose(.outdoor, for: try XCTUnwrap(next.run("a")))
        next.receive(try message([("a", "2026-12-15")], choice: "treadmill", at: noon), at: noon)
        XCTAssertEqual(next.choice(for: try XCTUnwrap(next.run("a"))), .treadmill)
        next.choose(.outdoor, for: try XCTUnwrap(next.run("a")))
        for choice in ["outdoor", "treadmill"] {
            next.receive(try message([("a", "2026-12-15")], choice: choice, at: noon), at: noon)
            XCTAssertEqual(next.choice(for: try XCTUnwrap(next.run("a"))).rawValue, choice)
        }
    }

    func testMarksARunRecordedHereAsDoneAtOnce() throws {
        let store = store()
        store.receive(try message([("a", "2026-12-15"), ("b", "2026-12-17")], at: noon), at: noon)
        store.markDone("a", at: noon)
        var page = store.page(at: noon)
        XCTAssertNil(today(page))
        XCTAssertEqual(isDoneToday(page), true)
        XCTAssertEqual(alsoToday(page), ["a"])
        XCTAssertEqual(later(page), ["b"])
        XCTAssertTrue(store.isDone(try XCTUnwrap(store.run("a"))))

        // The phone has logged it and no longer sends it
        store.receive(try message([("b", "2026-12-17")], at: noon), at: noon)
        page = self.store().page(at: noon)
        XCTAssertEqual(isDoneToday(page), true)
        XCTAssertEqual(isDoneToday(self.store().page(at: after(days: 1))), false)
    }

    func testShowsTheSecondRunOfADayOnceTheFirstIsDone() throws {
        let store = store()
        store.receive(try message([("a", "2026-12-15"), ("b", "2026-12-15")], at: noon), at: noon)
        XCTAssertEqual(alsoToday(store.page(at: noon)), ["b"])
        store.markDone("a", at: noon)
        XCTAssertEqual(today(store.page(at: noon)), "b")
    }

    func testSpeaksTheLanguageOfThePhone() throws {
        let store = store()
        store.receive(try message([], language: "hu", at: noon), at: noon)
        XCTAssertEqual(store.words("today"), "Ma")
        XCTAssertEqual(self.store().words("today"), "Ma")
        store.receive(try message([], language: "de", at: noon), at: noon)
        XCTAssertEqual(store.words("today"), "Heute")
    }

    func testKeepsTheListWhenTheNextOneCannotBeRead() throws {
        let store = store()
        store.receive(try message([("a", "2026-12-15")], at: noon), at: noon)
        store.receive(Data("{}".utf8), at: noon)
        XCTAssertEqual(today(store.page(at: noon)), "a")
    }

    func testTheOutdoorWorkoutHasTheIdOfThePhone() throws {
        let store = store()
        let id = UUID()
        store.receive(try message([("a", "2026-12-15")], ids: ["a": id], at: noon), at: noon)
        let plan = try OutdoorStart.plan(try XCTUnwrap(store.run("a")))
        XCTAssertEqual(plan.id, id)
        guard case .custom(let workout) = plan.workout else { return XCTFail("expected a custom workout") }
        XCTAssertEqual(workout.location, .outdoor)
    }
}
