import TreadmillRun
import XCTest
@testable import WatchApp

@MainActor
final class RecorderTests: XCTestCase {
    private let health = FakeWorkouts()
    private let file = RunFile(url: URL.temporaryDirectory.appending(path: "\(UUID()).json"))
    private let defaults = UserDefaults(suiteName: "RecorderTests")!
    private var time = t0
    private var signals: [StepSignal] = []
    private var told: [LiveMessage] = [] // to the phone

    override func setUp() async throws { defaults.removePersistentDomain(forName: "RecorderTests") }
    override func tearDown() async throws { try? file.delete() }

    // A new one on the same file and the same Health is the app after a crash
    private func recorder() -> Recorder {
        let recorder = Recorder(store: health, file: file, defaults: defaults, now: { self.time }, ticksByItself: false)
        recorder.onSignal = { self.signals.append($0) }
        recorder.onLive = { self.told.append($0) }
        recorder.onEnd = { self.told.append($0) }
        return recorder
    }

    // As the app does it: once a second
    private func run(_ recorder: Recorder, until seconds: Double) async {
        while time < at(seconds) {
            time = min(at(seconds), time.addingTimeInterval(1))
            recorder.tick()
        }
        await recorder.written()
    }

    private func started(_ plan: RunPlan) async throws -> Recorder {
        let recorder = recorder()
        try await recorder.start(plan)
        return recorder
    }

    // MARK: A whole run

    func testWritesTheDistanceThatIsShown() async throws {
        let recorder = try await started(easy)
        XCTAssertEqual(recorder.phase, .running)
        await run(recorder, until: 100.3)
        recorder.add(.speed(kph: 9))
        await run(recorder, until: 150)
        recorder.add(.pause)
        XCTAssertTrue(health.isPaused)
        await run(recorder, until: 200)
        recorder.add(.resume)
        XCTAssertFalse(health.isPaused)
        await run(recorder, until: 300)
        try await recorder.finish()
        let metres = try XCTUnwrap(recorder.state?.metres)
        XCTAssertEqual(metres, 100.3 / 3.6 * 10 + 149.7 / 3.6 * 9, accuracy: 0.001)
        XCTAssertEqual(health.metres, metres, accuracy: 0.1)
        XCTAssertEqual(health.saved.map(\.end), [at(300)])
        XCTAssertEqual(health.saved.first?.link.isComplete, false)
        XCTAssertEqual(recorder.phase, .askEffort)
        XCTAssertNil(try file.read())
    }

    func testWritesEveryFiveSecondsAndAtEveryEvent() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 4)
        XCTAssertEqual(health.pieces.count, 0)
        await run(recorder, until: 5)
        XCTAssertEqual(health.pieces.map(\.end), [at(5)])
        await run(recorder, until: 7)
        recorder.add(.speed(kph: 11))
        await recorder.written()
        XCTAssertEqual(health.pieces.map(\.end), [at(5), at(7)])
        XCTAssertEqual(try file.read()?.writtenUntil, at(7))
    }

    func testEndsWhereThePlanEndedWhenFinishedLater() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 960)
        XCTAssertEqual(recorder.state?.phase, .planDone)
        try await recorder.finish()
        XCTAssertEqual(health.saved.map(\.end), [at(360)])
        XCTAssertEqual(health.metres, 1000, accuracy: 0.1)
        XCTAssertEqual(health.saved.first?.link.isComplete, true)
    }

    func testKeepsTheMetresBeforeTheAnswerWhenRunningOn() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 660)
        XCTAssertEqual(health.metres, 1000, accuracy: 0.1)
        recorder.add(.keepRunning)
        await run(recorder, until: 720)
        try await recorder.finish()
        XCTAssertEqual(health.metres, 2000, accuracy: 0.1)
        XCTAssertEqual(health.saved.map(\.end), [at(720)])
        XCTAssertEqual(try XCTUnwrap(health.saved.first?.link.extra?.distanceM), 1000, accuracy: 0.1)
    }

    func testDiscardingSavesNothing() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 30)
        await recorder.discard()
        XCTAssertEqual(health.saved, [])
        XCTAssertEqual(health.pieces.count, 0)
        XCTAssertFalse(health.hasSession)
        XCTAssertNil(try file.read())
        XCTAssertEqual(recorder.phase, .idle)
        XCTAssertNil(recorder.state)
    }

    func testDeletesAtTheNextLaunchTheDistanceThatHealthKept() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 30)
        health.failsToDelete = true
        let id = try XCTUnwrap(file.read()).log.id
        await recorder.discard()
        XCTAssertEqual(recorder.phase, .idle)
        await self.recorder().recover()
        XCTAssertGreaterThan(health.metres, 0)
        health.failsToDelete = false
        await self.recorder().recover()
        XCTAssertEqual(health.metres, 0)
        XCTAssertEqual(health.deleted, [id])

        // Only once: the next run is left alone
        time = t0
        let next = try await started(easy)
        await run(next, until: 30)
        await self.recorder().recover()
        XCTAssertGreaterThan(health.metres, 0)
    }

    // Its file was not deleted either, so it was offered again and saved
    func testKeepsTheDistanceOfADiscardedRunThatWasSavedAfterAll() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 58)
        let stored = try XCTUnwrap(file.read())
        health.failsToDelete = true
        await recorder.discard()
        try file.write(stored)
        let after = self.recorder()
        await after.recover()
        try await after.saveRescued()
        health.failsToDelete = false
        // Also when Health can't say whether it is saved
        for failsToRead in [true, false] {
            health.failsToRead = failsToRead
            await self.recorder().recover()
            XCTAssertGreaterThan(health.metres, 0)
        }
    }

    func testSaysThatItDiscardsAndNotThatItSaves() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 30)
        var phase: Recorder.Phase?
        health.onDiscard = { phase = recorder.phase }
        await recorder.discard()
        XCTAssertEqual(phase, .discarding)
    }

    func testRefusesToStartWhileARunIsGoing() async throws {
        let recorder = try await started(easy)
        do {
            try await recorder.start(runWalk)
            XCTFail("expected it to be refused")
        } catch is Recorder.Busy {}
        XCTAssertEqual(recorder.plan, easy)
    }

    func testTellsWhichRunWasSavedButNotADiscardedOne() async throws {
        var saved: [String] = []
        let first = try await started(easy)
        first.onSaved = { saved.append($0.plannedId) }
        await run(first, until: 30)
        await first.discard()
        XCTAssertEqual(saved, [])
        try await first.start(easy)
        time = time.addingTimeInterval(30)
        try await first.finish()
        XCTAssertEqual(saved, [easy.plannedId])
    }

    func testDropsAHeartRateThatNoLongerComes() async throws {
        let recorder = try await started(easy)
        health.onChange?(.heartRate(151))
        await run(recorder, until: 20)
        XCTAssertEqual(recorder.heartRate, 151)
        await run(recorder, until: 21)
        XCTAssertNil(recorder.heartRate)
        health.onChange?(.heartRate(148))
        XCTAssertEqual(recorder.heartRate, 148)
    }

    func testRatesTheSavedRunOrNot() async throws {
        for (effort, expected) in [(nil, []), (7, [7])] as [(Int?, [Int])] {
            time = t0
            let recorder = try await started(easy)
            await run(recorder, until: 30)
            try await recorder.finish()
            await recorder.rate(effort)
            XCTAssertEqual(health.ratings, expected)
            XCTAssertEqual(recorder.phase, .idle)
        }
    }

    func testWalksAtTheSpeedLastUsedForWalking() async throws {
        let first = try await started(runWalk)
        await run(first, until: 110)
        XCTAssertEqual(first.state?.kph, 5)
        first.add(.speed(kph: 5.6))
        await run(first, until: 210)
        first.add(.speed(kph: 11))
        try await first.finish()
        time = t0
        let second = try await started(runWalk)
        XCTAssertEqual(second.state?.next?.kph, 5.6)
    }

    func testWalksAt31InMiles() async throws {
        let recorder = try await started(plan(runWalk.steps, unit: .mi))
        XCTAssertEqual(try XCTUnwrap(recorder.state?.next?.kph), 3.1 * 1.609344, accuracy: 1e-9)
    }

    // MARK: Signals

    func testTapsBeforeAndAtAChangeAndWhenThePlanIsDone() async throws {
        let recorder = try await started(runWalk)
        await run(recorder, until: 89)
        XCTAssertEqual(signals, [])
        await run(recorder, until: 95)
        XCTAssertEqual(signals, [.soon])
        await run(recorder, until: 105)
        XCTAssertEqual(signals, [.soon, .change])
        await run(recorder, until: 299)
        XCTAssertEqual(signals, [.soon, .change, .soon, .change])
        await run(recorder, until: 310)
        XCTAssertEqual(signals, [.soon, .change, .soon, .change, .planDone])
    }

    func testTicksOnTheSecondOfTheCountdown() async throws {
        let recorder = try await started(runWalk)
        time = at(50.4)
        recorder.tick()
        XCTAssertEqual(recorder.untilNextTick, 0.6, accuracy: 0.02)
        time = at(51)
        recorder.tick()
        XCTAssertEqual(recorder.untilNextTick, 1, accuracy: 0.02)
    }

    // MARK: Crashes

    func testFillsTheGapAfterACrash() async throws {
        for hidden in [false, true] {
            health.hidesWhatIsWritten = hidden
            time = t0
            let before = try await started(easy)
            await run(before, until: 58) // written until 55
            time = at(80)
            let after = recorder()
            await after.recover()
            XCTAssertEqual(after.phase, .running)
            XCTAssertEqual(try XCTUnwrap(after.state?.metres), 80 / 3.6 * 10, accuracy: 0.001)
            await run(after, until: 100)
            try await after.finish()
            XCTAssertEqual(health.metres, 100 / 3.6 * 10, accuracy: 0.1)
            await health.reset()
        }
    }

    func testCountsNothingTwiceWhenTheCrashCameBeforeTheFileWasWritten() async throws {
        let before = try await started(easy)
        await run(before, until: 58)
        var stored = try XCTUnwrap(file.read())
        stored.writtenUntil = at(50) // Health has 55
        try file.write(stored)
        time = at(60)
        let after = recorder()
        await after.recover()
        try await after.finish()
        XCTAssertEqual(health.metres, 60 / 3.6 * 10, accuracy: 0.1)
    }

    func testGoesOnInAPauseAfterACrash() async throws {
        let before = try await started(easy)
        await run(before, until: 36)
        before.add(.pause)
        await run(before, until: 50)
        time = at(90)
        let after = recorder()
        await after.recover()
        XCTAssertEqual(after.state?.phase, .paused)
        XCTAssertEqual(try XCTUnwrap(after.state?.metres), 100, accuracy: 0.001)
        after.add(.resume)
        XCTAssertFalse(health.isPaused)
        await run(after, until: 126)
        try await after.finish()
        XCTAssertEqual(health.metres, 200, accuracy: 0.1)
    }

    func testAPauseMadeWhileTheAppWasGoneStaysAPause() async throws {
        let before = try await started(easy)
        await run(before, until: 36)
        health.onChange = nil
        health.pauseFromOutside(true, at: at(50))
        time = at(90)
        let after = recorder()
        await after.recover()
        XCTAssertEqual(after.state?.phase, .paused)
        XCTAssertTrue(health.isPaused)
        XCTAssertEqual(try XCTUnwrap(after.state?.metres), 50 / 3.6 * 10, accuracy: 0.001)
        time = at(100)
        after.add(.resume)
        XCTAssertFalse(health.isPaused)
        await run(after, until: 136)
        try await after.finish()
        XCTAssertEqual(health.metres, 86 / 3.6 * 10, accuracy: 0.1)
    }

    func testAPauseThatWasOverBeforeTheAppCameBackCountsToo() async throws {
        let before = try await started(easy)
        await run(before, until: 36)
        health.onChange = nil
        health.pauseFromOutside(true, at: at(50))
        health.pauseFromOutside(false, at: at(70))
        time = at(90)
        let after = recorder()
        await after.recover()
        XCTAssertEqual(after.state?.phase, .running)
        XCTAssertEqual(try XCTUnwrap(after.state?.metres), 70 / 3.6 * 10, accuracy: 0.001)
    }

    // The session never heard that the run went on
    func testGoesOnAfterACrashWhenTheSessionStillPauses() async throws {
        let before = try await started(easy)
        await run(before, until: 36)
        health.pauseFromOutside(true, at: at(36))
        await run(before, until: 40)
        before.add(.resume)
        health.pause()
        time = at(50)
        let after = recorder()
        await after.recover()
        XCTAssertEqual(after.state?.phase, .running)
        XCTAssertFalse(health.isPaused)
    }

    func testAsksAgainWhenItCrashedAfterThePlan() async throws {
        let before = try await started(easy)
        await run(before, until: 400)
        time = at(500)
        let after = recorder()
        await after.recover()
        XCTAssertEqual(after.state?.phase, .planDone)
        XCTAssertEqual(signals, [.planDone]) // from before the crash only
        try await after.finish()
        XCTAssertEqual(health.metres, 1000, accuracy: 0.1)
        XCTAssertEqual(health.saved.map(\.end), [at(360)])
    }

    func testOffersARunWithoutASession() async throws {
        let before = try await started(easy)
        await run(before, until: 58)
        health.loseSession()
        time = at(5000)
        let after = recorder()
        await after.recover()
        XCTAssertEqual(after.phase, .rescue)
        XCTAssertEqual(try XCTUnwrap(after.state?.metres), 55 / 3.6 * 10, accuracy: 0.001)
        try await after.saveRescued()
        XCTAssertEqual(health.saved.map(\.end), [at(55)])
        XCTAssertEqual(health.saved.map(\.isWithoutSession), [true])
        XCTAssertEqual(health.metres, 55 / 3.6 * 10, accuracy: 0.1)
        XCTAssertEqual(after.phase, .askEffort)
        XCTAssertNil(try file.read())
    }

    // The system saves the lost session after the restart, before or after the runner has answered
    func testDeletesWhatTheSystemSavedOfARescuedRun() async throws {
        for (isSaved, isLate) in [(true, false), (true, true), (false, false), (false, true)] {
            time = t0
            let before = try await started(easy)
            await run(before, until: 58)
            health.loseSession()
            time = at(5000)
            let after = recorder()
            await after.recover()
            if !isLate { health.leftover = t0 }
            if isSaved { try await after.saveRescued() } else { await after.discard() }
            if isLate {
                health.leftover = t0
                await recorder().recover()
            }
            XCTAssertNil(health.leftover, "\(isSaved) \(isLate)")
            XCTAssertEqual(health.saved.count, isSaved ? 1 : 0)
            await health.reset()
        }
    }

    func testDeletesNoOtherWorkout() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 58)
        try await recorder.finish()
        health.leftover = t0
        await self.recorder().recover()
        XCTAssertEqual(health.leftover, t0)
    }

    func testARescuedRunCanBeDiscardedOrTriedAgain() async throws {
        let before = try await started(easy)
        await run(before, until: 58)
        health.loseSession()
        let after = recorder()
        await after.recover()
        health.failsToSave = true
        await assertThrows { try await after.saveRescued() }
        XCTAssertEqual(after.phase, .rescue)
        XCTAssertTrue(after.didFailToSave)
        XCTAssertNotNil(try file.read())
        await after.discard()
        XCTAssertEqual(after.phase, .idle)
        XCTAssertNil(try file.read())
        XCTAssertEqual(health.pieces.count, 0)
    }

    func testOffersNothingWhenNothingWasRun() async throws {
        _ = try await started(easy)
        health.loseSession()
        let after = recorder()
        await after.recover()
        XCTAssertEqual(after.phase, .idle)
        XCTAssertNil(try file.read())
    }

    func testEndsASessionWithoutARun() async throws {
        _ = try await started(easy)
        try file.delete()
        let after = recorder()
        await after.recover()
        XCTAssertEqual(after.phase, .idle)
        XCTAssertFalse(health.hasSession)
    }

    func testSavesARunOnceWhenItCrashedRightAfterSaving() async throws {
        for hasSession in [true, false] {
            time = t0
            let before = try await started(easy)
            await run(before, until: 58)
            var stored = try XCTUnwrap(file.read())
            try await before.finish()
            stored.endedAt = at(58)
            try file.write(stored)
            if hasSession { try await health.begin(at: t0) }
            let after = recorder()
            await after.recover()
            if after.phase == .rescue { try await after.saveRescued() }
            XCTAssertEqual(after.phase, .askEffort)
            XCTAssertEqual(health.saved.count, 1)
            XCTAssertFalse(health.hasSession)
            XCTAssertNil(try file.read())
            await health.reset()
        }
    }

    func testGoesOnSavingWhenItCrashedWhileSaving() async throws {
        let before = try await started(easy)
        await run(before, until: 58)
        health.failsToSave = true
        await assertThrows { try await before.finish() }
        health.failsToSave = false
        time = at(500)
        let after = recorder()
        await after.recover()
        XCTAssertEqual(health.saved.map(\.end), [at(58)])
        XCTAssertEqual(after.phase, .askEffort)
    }

    // MARK: Health says no

    func testKeepsTheRunWhenHealthRefusesToSave() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 100)
        health.failsToSave = true
        await assertThrows { try await recorder.finish() }
        XCTAssertEqual(recorder.phase, .saving)
        XCTAssertTrue(recorder.didFailToSave)
        XCTAssertNotNil(try file.read())
        health.failsToSave = false
        time = at(200)
        try await recorder.finish()
        XCTAssertEqual(health.saved.map(\.end), [at(100)]) // when Finish was pressed first
        XCTAssertFalse(recorder.didFailToSave)
        XCTAssertNil(try file.read())
    }

    func testWritesLaterWhatHealthRefused() async throws {
        let recorder = try await started(easy)
        health.failsToAdd = true
        await run(recorder, until: 60)
        XCTAssertEqual(health.metres, 0)
        XCTAssertEqual(try file.read()?.writtenUntil, t0)
        health.failsToAdd = false
        await run(recorder, until: 72)
        try await recorder.finish()
        XCTAssertEqual(health.metres, 200, accuracy: 0.1)
    }

    func testStartsNothingWithoutAccessOrSession() async throws {
        health.isAllowed = false
        let recorder = recorder()
        await assertThrows { try await recorder.start(easy) }
        XCTAssertEqual(recorder.phase, .idle)
        XCTAssertNil(try file.read())
        health.isAllowed = true
        health.failsToBegin = true
        await assertThrows { try await recorder.start(easy) }
        XCTAssertEqual(recorder.phase, .idle)
        XCTAssertNil(recorder.state)
        XCTAssertNil(try file.read())
        health.failsToBegin = false
        try await recorder.start(easy)
        XCTAssertEqual(recorder.phase, .running)
    }

    func testSavesWithoutTheSessionWhenTryingAgainFails() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 100)
        health.failsToSaveSession = true
        await assertThrows { try await recorder.finish() }
        XCTAssertEqual(health.saved, [])
        time = at(200)
        try await recorder.finish()
        XCTAssertEqual(health.saved.map(\.isWithoutSession), [true])
        XCTAssertEqual(health.saved.map(\.end), [at(100)])
        XCTAssertEqual(health.metres, 100 / 3.6 * 10, accuracy: 0.1)
        XCTAssertFalse(health.hasSession)
    }

    // A locked watch can save, but not read
    func testSavesWithoutReadingFirst() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 100)
        health.failsToRead = true
        try await recorder.finish()
        XCTAssertEqual(health.saved.count, 1)
    }

    func testRescuesTheWholeRunWhenHealthRefusedItsDistance() async throws {
        let before = try await started(easy)
        health.failsToAdd = true
        await run(before, until: 58)
        health.loseSession()
        time = at(5000)
        let after = recorder()
        await after.recover()
        XCTAssertEqual(after.phase, .rescue)
        try await after.saveRescued()
        XCTAssertEqual(health.saved.map(\.end), [at(55)])
    }

    func testDoesNotDiscardWhatIsSaved() async throws {
        for isReadable in [true, false] {
            time = t0
            let before = try await started(easy)
            await run(before, until: 58)
            var stored = try XCTUnwrap(file.read())
            try await before.finish()
            stored.endedAt = at(58)
            try file.write(stored)
            health.failsToRead = !isReadable
            let after = recorder()
            await after.recover()
            XCTAssertEqual(after.phase, isReadable ? .askEffort : .rescue)
            health.failsToRead = false
            await after.discard()
            XCTAssertGreaterThan(health.metres, 0)
            XCTAssertNil(try file.read())
            await health.reset()
        }
    }

    func testAsksForTheSessionAgainWhenThatFailed() async throws {
        let before = try await started(easy)
        await run(before, until: 58)
        health.failsToRecover = 1
        let after = recorder()
        await after.recover()
        XCTAssertEqual(after.phase, .running)
    }

    func testKeepsARunFileThatCannotBeRead() async throws {
        let damaged = Data("{".utf8)
        try damaged.write(to: file.url)
        let recorder = recorder()
        await recorder.recover()
        XCTAssertEqual(recorder.phase, .idle)
        try await recorder.start(easy)
        XCTAssertEqual(try Data(contentsOf: file.unreadable), damaged)
        try FileManager.default.removeItem(at: file.unreadable)
    }

    // MARK: From outside

    func testAQuickPauseIsNotTakenForOneFromOutside() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 36)
        recorder.add(.pause)
        recorder.add(.resume)
        health.echo(true, at: at(36))
        XCTAssertEqual(recorder.state?.phase, .running)
        health.echo(false, at: at(36))
        XCTAssertEqual(recorder.state?.phase, .running)
        XCTAssertFalse(health.isPaused)
        await run(recorder, until: 72)
        XCTAssertEqual(try XCTUnwrap(recorder.state?.metres), 200, accuracy: 0.001)
        health.pauseFromOutside(true, at: at(72))
        XCTAssertEqual(recorder.state?.phase, .paused)
    }

    // The session may be too busy pausing to hear that it should go on
    func testAsksTheSessionAgainWhenItMissedGoOn() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 36)
        recorder.add(.pause)
        recorder.add(.resume)
        health.pause()
        health.echo(true, at: at(36))
        XCTAssertFalse(health.isPaused)
    }

    func testTakesAPauseFromOutside() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 36)
        health.pauseFromOutside(true, at: at(36))
        XCTAssertEqual(recorder.state?.phase, .paused)
        await run(recorder, until: 50)
        health.pauseFromOutside(false, at: at(50))
        await run(recorder, until: 86)
        try await recorder.finish()
        XCTAssertEqual(health.metres, 200, accuracy: 0.1)
    }

    func testStaysInStepWhenPausedFromOutsideAfterThePlan() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 400)
        health.pauseFromOutside(true, at: at(400))
        XCTAssertEqual(recorder.state?.phase, .planDone)
        XCTAssertFalse(health.isPaused)
    }

    func testSavesWhenTheSessionEndsFromOutside() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 36)
        health.endFromOutside(at: at(36))
        await recorder.finished()
        XCTAssertEqual(health.saved.map(\.end), [at(36)])
        XCTAssertEqual(recorder.phase, .askEffort)
    }

    func testSavesWhenTheSessionEndedWhileTheAppWasGone() async throws {
        let before = try await started(easy)
        await run(before, until: 58)
        before.onSignal = nil
        health.onChange = nil
        health.endFromOutside(at: at(70))
        time = at(500)
        let after = recorder()
        await after.recover()
        XCTAssertEqual(health.saved.map(\.end), [at(70)])
        XCTAssertEqual(health.metres, 70 / 3.6 * 10, accuracy: 0.1)
    }

    // MARK: The phone

    private func press(_ kind: Command.Kind, on message: LiveMessage) -> Command {
        Command(
            id: UUID(), runId: message.runId, number: message.number, stepIndex: message.state.stepIndex, kind: kind)
    }

    func testCarriesOutAPressOnce() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 10)
        let press = press(.slower, on: try XCTUnwrap(told.last))
        recorder.carryOut(press)
        recorder.carryOut(press)
        XCTAssertEqual(recorder.state?.kph, 9.9)
        XCTAssertEqual(told.last?.answered, [press.id])

        let after = self.recorder()
        await after.recover()
        after.carryOut(press)
        XCTAssertEqual(after.state?.kph, 9.9)
        XCTAssertEqual(told.last?.answered, [press.id])
    }

    func testAnswersALatePressWithoutCarryingItOut() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 10)
        let press = press(.pause, on: try XCTUnwrap(told.last))
        await run(recorder, until: 14)
        let before = told.count
        recorder.carryOut(press)
        XCTAssertEqual(recorder.state?.phase, .running)
        XCTAssertEqual(told.count, before + 1) // at once
        XCTAssertEqual(told.last?.answered, [press.id])
        XCTAssertEqual(try file.read()?.seen.count, 1)
    }

    func testTellsThePhoneAtTheStartEverySecondAndAtEveryChange() async throws {
        let recorder = try await started(runWalk)
        XCTAssertEqual(told.map(\.state.metres), [0])
        await run(recorder, until: 5)
        XCTAssertEqual(told.map(\.sentAt), (0...5).map { at(Double($0)) })
        recorder.add(.speed(kph: 11))
        XCTAssertEqual(told.last?.state.kph, 11)
        recorder.add(.pause)
        XCTAssertEqual(told.last?.state.phase, .paused)
        await run(recorder, until: 7)
        XCTAssertEqual(told.last?.sentAt, at(7))
        XCTAssertEqual(told.map(\.number), told.map(\.number).sorted())
        XCTAssertEqual(Set(told.map(\.number)).count, told.count)
        XCTAssertEqual(told.compactMap(\.ended), [])
    }

    func testTellsThePhoneThatTheRunIsOverAsSoonAsItIsFinished() async throws {
        health.failsToSave = true
        let recorder = try await started(easy)
        await run(recorder, until: 30)
        await assertThrows { try await recorder.finish() }
        XCTAssertEqual(told.last?.ended, .saved)
        XCTAssertEqual(told.filter { $0.ended == nil }.last?.sentAt, at(30))
        await run(recorder, until: 40)
        XCTAssertEqual(told.last?.ended, .saved)
    }

    func testTellsThePhoneThatTheRunWasDiscarded() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 30)
        await recorder.discard()
        XCTAssertEqual(told.last?.ended, .discarded)
    }

    func testTellsThePhoneAboutARunWithoutASessionOnceItIsAnswered() async throws {
        let before = try await started(easy)
        await run(before, until: 30)
        health.loseSession()
        told = []
        let after = recorder()
        await after.recover()
        XCTAssertEqual(told, [])
        try await after.saveRescued()
        XCTAssertEqual(told.map(\.ended), [.saved])
    }

    private func assertThrows(_ work: () async throws -> Void, line: UInt = #line) async {
        do {
            try await work()
            XCTFail("should have thrown", line: line)
        } catch {}
    }
}
